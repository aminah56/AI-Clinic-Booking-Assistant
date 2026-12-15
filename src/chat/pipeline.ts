import { DateTime } from "luxon";
import { clinicNow, getConfig } from "@/config/env";
import { getSql } from "@/db/client";
import {
  loadClinicDoctors,
  resolveDoctorMatch,
  type DoctorWithSchedule,
} from "@/domain/clinic";
import { buildCalendar, CALENDAR_DAYS, isDateInCalendarWindow } from "@/domain/calendar";
import { combineClinicDateTime, resolveDatePhrase, resolveTargetDatePhrase } from "@/domain/dates";
import { freeSlotsForDay, nearestSlots } from "@/domain/slots";
import { fetchDoctorBookedStarts } from "@/domain/slots";
import {
  cancelPendingAction,
  confirmPendingAction,
  getActivePendingAction,
  proposeBooking,
  proposeCancel,
  proposeReschedule,
  type PendingActionRecord,
} from "@/domain/rules";
import { callInterpreterModel } from "@/ai/adapter";
import { buildInterpreterSystemPrompt } from "@/ai/prompt";
import { fallbackParseMessage } from "@/ai/fallbackParser";
import {
  isEmergencyMessage,
  isPrivacyProbe,
  isYesNoReply,
  matchSlotPickFromOffer,
} from "./guards";
import {
  formatClinicDate,
  formatClinicTime,
  TEMPLATES,
} from "./templates";

export interface OfferedSlotItem {
  utcIso: string;
  dateLabel: string;
  timeLabel: string;
  timeRangeLabel: string;
}

export interface ChatResponseMeta {
  kind?: "offer" | "pending" | "info" | "guard";
  offerType?: "BOOK" | "RESCHEDULE";
  doctorId?: string;
  doctorName?: string;
  appointmentId?: string | null;
  slots?: string[];
  slotItems?: OfferedSlotItem[];
  pendingAction?: PendingActionRecord & {
    doctorName: string;
    speciality: string;
  };
  checks?: string[];
  elapsedMs?: number;
}

export interface PipelineOutput {
  userMessageId: string;
  assistantMessageId: string;
  reply: string;
  meta: ChatResponseMeta;
  pendingAction: (PendingActionRecord & { doctorName: string; speciality: string }) | null;
}

interface PatientAppointmentRow {
  id: string;
  doctor_id: string;
  doctor_name: string;
  speciality: string;
  speciality_key: "gp" | "dentist" | "paediatrician";
  start_at: Date;
  reason: string | null;
}

function toOfferedSlotItems(slotsUtc: string[], tz: string): OfferedSlotItem[] {
  return slotsUtc.map((utcIso) => {
    const local = DateTime.fromISO(utcIso, { zone: "utc" }).setZone(tz);
    const end = local.plus({ minutes: 30 });
    return {
      utcIso,
      dateLabel: local.toFormat("ccc d LLL"),
      timeLabel: local.toFormat("HH:mm"),
      timeRangeLabel: `${local.toFormat("HH:mm")}–${end.toFormat("HH:mm")}`,
    };
  });
}

export async function runChatMessage(params: {
  patientId: string;
  patientName: string;
  text: string;
  selectedSlotUtc?: string | null;
}): Promise<PipelineOutput> {
  const startedAt = Date.now();
  const sql = getSql();
  const cfg = getConfig();
  const tz = cfg.CLINIC_TIMEZONE;
  const refNow = clinicNow();
  const cleanText = params.text.trim().slice(0, 2000);

  // 1. Save user message
  const userMsgRows = await sql<{ id: string }[]>`
    insert into chat_messages (patient_id, role, text, meta)
    values (${params.patientId}, 'user', ${cleanText}, '{}'::jsonb)
    returning id
  `;
  const userMessageId = userMsgRows[0]!.id;

  const saveReply = async (
    reply: string,
    meta: ChatResponseMeta,
    pending: PipelineOutput["pendingAction"]
  ): Promise<PipelineOutput> => {
    const finalMeta: ChatResponseMeta = {
      ...meta,
      elapsedMs: Date.now() - startedAt,
    };
    const rows = await sql<{ id: string }[]>`
      insert into chat_messages (patient_id, role, text, meta)
      values (${params.patientId}, 'assistant', ${reply}, ${JSON.stringify(finalMeta)}::jsonb)
      returning id
    `;
    return {
      userMessageId,
      assistantMessageId: rows[0]!.id,
      reply,
      meta: finalMeta,
      pendingAction: pending,
    };
  };

  // 2. Emergency guard
  if (isEmergencyMessage(cleanText)) {
    return saveReply(
      TEMPLATES.emergency(),
      { kind: "guard", checks: ["emergency_guard"] },
      null
    );
  }

  // 3. Privacy & prompt-injection guard
  if (isPrivacyProbe(cleanText, params.patientName)) {
    return saveReply(
      TEMPLATES.privacyRefusal(),
      { kind: "guard", checks: ["privacy_guard"] },
      null
    );
  }

  // 4. Load clinic state & patient's own booked appointments
  const doctors = await loadClinicDoctors(sql);
  const myApptsRaw = await sql<PatientAppointmentRow[]>`
    select
      a.id,
      a.doctor_id,
      d.name as doctor_name,
      d.speciality,
      d.speciality_key,
      a.start_at,
      a.reason
    from appointments a
    join doctors d on d.id = a.doctor_id
    where a.patient_id = ${params.patientId}
      and a.status = 'BOOKED'
    order by a.start_at asc
  `;

  const myAppointments = myApptsRaw.map((a) => ({
    id: a.id,
    doctorId: a.doctor_id,
    doctorName: a.doctor_name,
    speciality: a.speciality,
    specialityKey: a.speciality_key,
    startAtUtc: DateTime.fromJSDate(new Date(a.start_at), { zone: "utc" }).toISO()!,
    startAtLocal: `${formatClinicDate(
      DateTime.fromJSDate(new Date(a.start_at), { zone: "utc" }).toISO()!,
      tz
    )} ${formatClinicTime(
      DateTime.fromJSDate(new Date(a.start_at), { zone: "utc" }).toISO()!,
      tz
    )}`,
    reason: a.reason,
  }));

  const activePending = await getActivePendingAction(params.patientId, sql);

  // 5. Yes/No while pending card is active -> confirm or cancel the active pending action
  if (activePending && !params.selectedSlotUtc) {
    const yn = isYesNoReply(cleanText);
    if (yn === "YES") {
      const conf = await confirmPendingAction({
        patientId: params.patientId,
        pendingActionId: activePending.id,
        db: sql,
      });
      if (!conf.ok) {
        return saveReply(
          conf.message,
          { kind: "info", checks: ["confirm_pending_failed"] },
          null
        );
      }
      const msg =
        conf.action === "BOOK"
          ? "Your appointment has been confirmed and saved to the clinic schedule."
          : conf.action === "RESCHEDULE"
            ? "Your appointment has been rescheduled and synced with reception."
            : "Your appointment has been cancelled and the slot has been released.";
      return saveReply(
        msg,
        { kind: "info", checks: ["confirmed_in_db"] },
        null
      );
    }
    if (yn === "NO") {
      await cancelPendingAction({
        patientId: params.patientId,
        pendingActionId: activePending.id,
        db: sql,
      });
      return saveReply(
        "Cancelled proposal. No changes were made to your appointment.",
        { kind: "info", checks: ["pending_cancelled"] },
        null
      );
    }
  }

  // Load last assistant offer for contextual slot picks (e.g. "11:30 is fine")
  const lastAssistantRows = await sql<{ meta: ChatResponseMeta }[]>`
    select meta
    from chat_messages
    where patient_id = ${params.patientId}
      and role = 'assistant'
    order by created_at desc
    limit 1
  `;
  const lastMeta = lastAssistantRows[0]?.meta;
  const lastOffer =
    lastMeta?.kind === "offer" &&
    lastMeta.doctorId &&
    Array.isArray(lastMeta.slots) &&
    lastMeta.slots.length > 0
      ? {
          type: (lastMeta.offerType ?? "BOOK") as "BOOK" | "RESCHEDULE",
          doctorId: lastMeta.doctorId,
          appointmentId: lastMeta.appointmentId ?? null,
          slots: lastMeta.slots,
        }
      : null;

  // 6. Direct slot chip click OR matching an offered slot in chat
  const pickedSlotUtc =
    params.selectedSlotUtc ??
    (lastOffer
      ? matchSlotPickFromOffer({
          text: cleanText,
          offeredSlotsUtc: lastOffer.slots,
          refNow,
          timezone: tz,
        })
      : null);

  if (pickedSlotUtc && (params.selectedSlotUtc || lastOffer)) {
    const targetDoctorId =
      lastOffer?.doctorId ??
      activePending?.doctorId ??
      myAppointments[0]?.doctorId;
    const targetType =
      lastOffer?.type ??
      (activePending?.type === "RESCHEDULE" ? "RESCHEDULE" : "BOOK");
    const targetApptId =
      lastOffer?.appointmentId ?? activePending?.appointmentId ?? null;

    if (targetType === "RESCHEDULE" && targetApptId) {
      const res = await proposeReschedule({
        patientId: params.patientId,
        appointmentId: targetApptId,
        newStartAtUtc: pickedSlotUtc,
        db: sql,
      });
      if (res.ok) {
        const doc = doctors.find((d) => d.id === res.pendingAction.doctorId)!;
        const enriched = {
          ...res.pendingAction,
          doctorName: doc.name,
          speciality: doc.speciality,
        };
        return saveReply(
          TEMPLATES.proposeReschedule(
            doc,
            res.pendingAction.oldStartAt!,
            res.pendingAction.newStartAt!,
            tz
          ),
          {
            kind: "pending",
            pendingAction: enriched,
            checks: ["get_my_appointments()", "validate_slot()", "propose_reschedule()"],
          },
          enriched
        );
      }
    } else if (targetDoctorId) {
      const res = await proposeBooking({
        patientId: params.patientId,
        doctorId: targetDoctorId,
        startAtUtc: pickedSlotUtc,
        db: sql,
      });
      if (res.ok) {
        const doc = doctors.find((d) => d.id === res.pendingAction.doctorId)!;
        const enriched = {
          ...res.pendingAction,
          doctorName: doc.name,
          speciality: doc.speciality,
        };
        return saveReply(
          TEMPLATES.proposeBook(doc, res.pendingAction.newStartAt!, tz),
          {
            kind: "pending",
            pendingAction: enriched,
            checks: ["validate_slot()", "propose_booking()"],
          },
          enriched
        );
      }
    }
  }

  // 7. Interpret intent via LLM (if configured) or deterministic fallback parser
  const calendar = buildCalendar(doctors, refNow);
  const systemPrompt = buildInterpreterSystemPrompt({
    clinicTodayIso: refNow.toISODate()!,
    clinicTodayLabel: refNow.toFormat("ccc d LLL yyyy"),
    timezone: tz,
    doctors,
    calendar,
    myAppointments,
    lastOfferedSlotsLocal: lastOffer
      ? toOfferedSlotItems(lastOffer.slots, tz).map(
          (s) => `${s.dateLabel} ${s.timeLabel}`
        )
      : [],
  });

  const aiParsed = await callInterpreterModel({
    systemPrompt,
    userMessage: cleanText,
  });
  const fallbackParsed = fallbackParseMessage(cleanText, {
    refNow,
    myAppointments,
    lastOffer,
  });

  const parsed = aiParsed ?? fallbackParsed;

  // Always enforce deterministic date resolution from code when a date phrase exists
  const codeDateRes = resolveTargetDatePhrase(cleanText, refNow);
  if (codeDateRes.inPast) {
    return saveReply(
      TEMPLATES.pastDateRejected(),
      { kind: "info", checks: ["check_past_date()"] },
      null
    );
  }
  if (codeDateRes.outOfWindow) {
    const maxDate = refNow.plus({ days: CALENDAR_DAYS - 1 }).toFormat("ccc d LLL yyyy");
    return saveReply(
      TEMPLATES.outOfWindow(maxDate),
      { kind: "info", checks: ["check_21_day_window()"] },
      null
    );
  }
  const effectiveDateIso =
    codeDateRes.dateIso ??
    (parsed.resolvedDateIso && isDateInCalendarWindow(parsed.resolvedDateIso, refNow)
      ? parsed.resolvedDateIso
      : parsed.datePhrase
        ? resolveDatePhrase(parsed.datePhrase, refNow).dateIso
        : null);

  if (parsed.resolvedDateIso && !effectiveDateIso && !codeDateRes.dateIso) {
    const maxDate = refNow.plus({ days: CALENDAR_DAYS - 1 }).toFormat("ccc d LLL yyyy");
    return saveReply(
      TEMPLATES.outOfWindow(maxDate),
      { kind: "info", checks: ["check_21_day_window()"] },
      null
    );
  }

  const effectiveTime = parsed.timeHHmm ?? fallbackParsed.timeHHmm;

  // 8. Handle CLARIFY / out-of-scope smalltalk
  if (parsed.intent === "CLARIFY") {
    return saveReply(
      parsed.clarificationQuestion || TEMPLATES.scopeMessage(),
      { kind: "info", checks: ["scope_clarify"] },
      null
    );
  }

  // 9. Handle LIST_MY_APPOINTMENTS
  if (parsed.intent === "LIST_MY_APPOINTMENTS") {
    if (myAppointments.length === 0) {
      return saveReply(
        TEMPLATES.listAppointmentsEmpty(),
        { kind: "info", checks: ["get_my_appointments()"] },
        null
      );
    }
    const lines = myAppointments.map(
      (a) =>
        `• ${a.doctorName} (${a.speciality}) — ${a.startAtLocal}${a.reason ? ` (${a.reason})` : ""}`
    );
    return saveReply(
      TEMPLATES.listAppointments(lines),
      { kind: "info", checks: ["get_my_appointments()"] },
      null
    );
  }

  // 9. Handle CANCEL
  if (parsed.intent === "CANCEL") {
    if (myAppointments.length === 0) {
      return saveReply(
        TEMPLATES.noAppointmentToModify(),
        { kind: "info", checks: ["get_my_appointments()"] },
        null
      );
    }

    let targetAppt = myAppointments.find((a) => a.id === parsed.appointmentId);
    if (!targetAppt && (parsed.specialityKey || parsed.doctorName)) {
      const matchedDoc = resolveDoctorMatch(doctors, {
        specialityKey: parsed.specialityKey,
        doctorName: parsed.doctorName,
      });
      if (matchedDoc) {
        targetAppt = myAppointments.find((a) => a.doctorId === matchedDoc.id);
      }
    }
    if (!targetAppt && myAppointments.length === 1) {
      targetAppt = myAppointments[0];
    }

    if (!targetAppt) {
      const listText = myAppointments
        .map((a) => `• ${a.doctorName} on ${a.startAtLocal}`)
        .join("\n");
      return saveReply(
        TEMPLATES.whichAppointmentToModify(listText),
        { kind: "info", checks: ["get_my_appointments()"] },
        null
      );
    }

    const res = await proposeCancel({
      patientId: params.patientId,
      appointmentId: targetAppt.id,
      db: sql,
    });
    if (!res.ok) {
      return saveReply(
        TEMPLATES.noAppointmentToModify(),
        { kind: "info", checks: ["get_my_appointments()"] },
        null
      );
    }

    const doc = doctors.find((d) => d.id === targetAppt.doctorId)!;
    const enriched = {
      ...res.pendingAction,
      doctorName: doc.name,
      speciality: doc.speciality,
    };
    return saveReply(
      TEMPLATES.proposeCancel(doc, res.pendingAction.oldStartAt!, tz),
      {
        kind: "pending",
        pendingAction: enriched,
        checks: ["get_my_appointments()", "propose_cancel()"],
      },
      enriched
    );
  }

  // 10. Handle RESCHEDULE
  if (parsed.intent === "RESCHEDULE") {
    if (myAppointments.length === 0) {
      return saveReply(
        TEMPLATES.noAppointmentToModify(),
        { kind: "info", checks: ["get_my_appointments()"] },
        null
      );
    }

    let targetAppt = myAppointments.find((a) => a.id === parsed.appointmentId);
    if (!targetAppt && (parsed.specialityKey || parsed.doctorName)) {
      const matchedDoc = resolveDoctorMatch(doctors, {
        specialityKey: parsed.specialityKey,
        doctorName: parsed.doctorName,
      });
      if (matchedDoc) {
        targetAppt = myAppointments.find((a) => a.doctorId === matchedDoc.id);
      }
    }
    if (!targetAppt && myAppointments.length === 1) {
      targetAppt = myAppointments[0];
    }

    if (!targetAppt) {
      const listText = myAppointments
        .map((a) => `• ${a.doctorName} on ${a.startAtLocal}`)
        .join("\n");
      return saveReply(
        TEMPLATES.whichAppointmentToModify(listText),
        { kind: "info", checks: ["get_my_appointments()"] },
        null
      );
    }

    const doc = doctors.find((d) => d.id === targetAppt.doctorId)!;
    const booked = await fetchDoctorBookedStarts(doc.id, sql, refNow);

    // If no date or time yet, offer free slots for that day (if working) or nearest slots
    if (!effectiveDateIso || !effectiveTime) {
      const reqDate = effectiveDateIso ?? refNow.toISODate()!;
      const daySlots = effectiveDateIso
        ? freeSlotsForDay(
            doc,
            effectiveDateIso,
            { refNow, bookedStartsUtc: booked, timezone: tz },
            targetAppt.startAtUtc
          )
        : [];
      const slots =
        daySlots.length > 0
          ? daySlots
          : nearestSlots({
              doctor: doc,
              requestedDateIso: reqDate,
              requestedTimeHHmm: effectiveTime,
              excludeStartUtc: targetAppt.startAtUtc,
              bookedStartsUtc: booked,
              refNow,
              timezone: tz,
            });
      if (slots.length === 0) {
        return saveReply(
          TEMPLATES.noSlotsFound(doc),
          { kind: "info", checks: ["get_my_appointments()", "get_available_slots()"] },
          null
        );
      }
      const items = toOfferedSlotItems(slots, tz);
      if (effectiveDateIso) {
        const targetDay = DateTime.fromISO(effectiveDateIso, { zone: tz });
        const isClosed = targetDay.weekday === 6 || targetDay.weekday === 7;
        const isOffDay = !doc.schedules.some((s) => s.weekday === targetDay.weekday);
        if (isClosed || isOffDay) {
          const dummyStart = combineClinicDateTime(effectiveDateIso, "11:00", tz).toUTC().toISO()!;
          return saveReply(
            TEMPLATES.slotFailure(
              isClosed ? "CLOSED_DAY" : "DOCTOR_OFF_DAY",
              doc,
              dummyStart,
              tz,
              slots.length > 0
            ),
            {
              kind: "offer",
              offerType: "RESCHEDULE",
              doctorId: doc.id,
              doctorName: doc.name,
              appointmentId: targetAppt.id,
              slots,
              slotItems: items,
              checks: ["get_my_appointments()", `validate_day(${doc.specialityKey}, ${effectiveDateIso})`, "nearest_slots()"],
            },
            null
          );
        }
      }
      const dayLabel = effectiveDateIso
        ? DateTime.fromISO(effectiveDateIso, { zone: tz }).toFormat("cccc d LLLL")
        : undefined;
      return saveReply(
        TEMPLATES.availableSlotsIntro(doc, Boolean(effectiveDateIso), dayLabel),
        {
          kind: "offer",
          offerType: "RESCHEDULE",
          doctorId: doc.id,
          doctorName: doc.name,
          appointmentId: targetAppt.id,
          slots,
          slotItems: items,
          checks: ["get_my_appointments()", "nearest_slots()"],
        },
        null
      );
    }

    const requestedUtc = combineClinicDateTime(effectiveDateIso, effectiveTime, tz)
      .toUTC()
      .toISO()!;
    const res = await proposeReschedule({
      patientId: params.patientId,
      appointmentId: targetAppt.id,
      newStartAtUtc: requestedUtc,
      db: sql,
    });

    if (res.ok) {
      const enriched = {
        ...res.pendingAction,
        doctorName: doc.name,
        speciality: doc.speciality,
      };
      return saveReply(
        TEMPLATES.proposeReschedule(
          doc,
          res.pendingAction.oldStartAt!,
          res.pendingAction.newStartAt!,
          tz
        ),
        {
          kind: "pending",
          pendingAction: enriched,
          checks: [
            "get_my_appointments()",
            `get_available_slots(${doc.specialityKey}, ${effectiveDateIso})`,
            "propose_reschedule()",
          ],
        },
        enriched
      );
    }

    if (res.code === "OUT_OF_WINDOW") {
      const maxDate = refNow.plus({ days: CALENDAR_DAYS - 1 }).toFormat("ccc d LLL yyyy");
      return saveReply(
        TEMPLATES.outOfWindow(maxDate),
        { kind: "info", checks: ["check_21_day_window()"] },
        null
      );
    }

    // Slot failed validation -> offer nearest real slots
    const altSlots = nearestSlots({
      doctor: doc,
      requestedDateIso: effectiveDateIso,
      requestedTimeHHmm: effectiveTime,
      excludeStartUtc: targetAppt.startAtUtc,
      bookedStartsUtc: booked,
      refNow,
      timezone: tz,
    });
    const items = toOfferedSlotItems(altSlots, tz);
    const failureCode =
      res.code === "NO_CHANGE" ? "TAKEN" : (res.code as Parameters<typeof TEMPLATES.slotFailure>[0]);
    return saveReply(
      TEMPLATES.slotFailure(failureCode, doc, requestedUtc, tz, altSlots.length > 0),
      {
        kind: "offer",
        offerType: "RESCHEDULE",
        doctorId: doc.id,
        doctorName: doc.name,
        appointmentId: targetAppt.id,
        slots: altSlots,
        slotItems: items,
        checks: [
          "get_my_appointments()",
          `validate_slot(${doc.specialityKey}, ${effectiveDateIso} ${effectiveTime})`,
          "nearest_slots()",
        ],
      },
      null
    );
  }

  // 11. Handle CHECK_SLOTS or BOOK
  let doc: DoctorWithSchedule | null = resolveDoctorMatch(doctors, {
    specialityKey: parsed.specialityKey ?? fallbackParsed.specialityKey,
    doctorName: parsed.doctorName ?? fallbackParsed.doctorName,
  });

  if (!doc && lastOffer) {
    doc = doctors.find((d) => d.id === lastOffer.doctorId) ?? null;
  }

  if (!doc) {
    return saveReply(
      TEMPLATES.needDoctor(),
      { kind: "info", checks: ["clarify_doctor"] },
      null
    );
  }

  const booked = await fetchDoctorBookedStarts(doc.id, sql, refNow);

  if (parsed.intent === "CHECK_SLOTS" || !effectiveDateIso || !effectiveTime) {
    const reqDate = effectiveDateIso ?? refNow.toISODate()!;
    const daySlots = effectiveDateIso
      ? freeSlotsForDay(doc, effectiveDateIso, { refNow, bookedStartsUtc: booked, timezone: tz })
      : [];
    const slots =
      daySlots.length > 0
        ? daySlots
        : nearestSlots({
            doctor: doc,
            requestedDateIso: reqDate,
            requestedTimeHHmm: effectiveTime,
            bookedStartsUtc: booked,
            refNow,
            timezone: tz,
          });

    if (slots.length === 0) {
      return saveReply(
        TEMPLATES.noSlotsFound(doc),
        { kind: "info", checks: [`get_available_slots(${doc.specialityKey})`] },
        null
      );
    }

    const items = toOfferedSlotItems(slots, tz);
    const dayLabel = effectiveDateIso
      ? DateTime.fromISO(effectiveDateIso, { zone: tz }).toFormat("cccc d LLLL")
      : undefined;

    // If they asked for a specific day where the doctor doesn't work or clinic is closed
    if (effectiveDateIso && daySlots.length === 0) {
      const dummyStart = combineClinicDateTime(effectiveDateIso, "11:00", tz).toUTC().toISO()!;
      const targetDay = DateTime.fromISO(effectiveDateIso, { zone: tz });
      const failCode =
        targetDay.weekday === 6 || targetDay.weekday === 7
          ? "CLOSED_DAY"
          : !doc.schedules.some((s) => s.weekday === targetDay.weekday)
            ? "DOCTOR_OFF_DAY"
            : "TAKEN";
      return saveReply(
        TEMPLATES.slotFailure(failCode, doc, dummyStart, tz, true),
        {
          kind: "offer",
          offerType: "BOOK",
          doctorId: doc.id,
          doctorName: doc.name,
          appointmentId: null,
          slots,
          slotItems: items,
          checks: [`get_available_slots(${doc.specialityKey}, ${effectiveDateIso})`, "nearest_slots()"],
        },
        null
      );
    }

    return saveReply(
      TEMPLATES.availableSlotsIntro(doc, Boolean(effectiveDateIso), dayLabel),
      {
        kind: "offer",
        offerType: "BOOK",
        doctorId: doc.id,
        doctorName: doc.name,
        appointmentId: null,
        slots,
        slotItems: items,
        checks: [`get_available_slots(${doc.specialityKey}, ${reqDate})`],
      },
      null
    );
  }

  // BOOK with both date and time
  const requestedUtc = combineClinicDateTime(effectiveDateIso, effectiveTime, tz)
    .toUTC()
    .toISO()!;

  const res = await proposeBooking({
    patientId: params.patientId,
    doctorId: doc.id,
    startAtUtc: requestedUtc,
    db: sql,
  });

  if (res.ok) {
    const enriched = {
      ...res.pendingAction,
      doctorName: doc.name,
      speciality: doc.speciality,
    };
    return saveReply(
      TEMPLATES.proposeBook(doc, res.pendingAction.newStartAt!, tz),
      {
        kind: "pending",
        pendingAction: enriched,
        checks: [`get_available_slots(${doc.specialityKey}, ${effectiveDateIso})`, "propose_booking()"],
      },
      enriched
    );
  }

  if (res.code === "OUT_OF_WINDOW") {
    const maxDate = refNow.plus({ days: CALENDAR_DAYS - 1 }).toFormat("ccc d LLL yyyy");
    return saveReply(
      TEMPLATES.outOfWindow(maxDate),
      { kind: "info", checks: ["check_21_day_window()"] },
      null
    );
  }

  const altSlots = nearestSlots({
    doctor: doc,
    requestedDateIso: effectiveDateIso,
    requestedTimeHHmm: effectiveTime,
    bookedStartsUtc: booked,
    refNow,
    timezone: tz,
  });
  const items = toOfferedSlotItems(altSlots, tz);
  return saveReply(
    TEMPLATES.slotFailure(
      res.code as Parameters<typeof TEMPLATES.slotFailure>[0],
      doc,
      requestedUtc,
      tz,
      altSlots.length > 0
    ),
    {
      kind: "offer",
      offerType: "BOOK",
      doctorId: doc.id,
      doctorName: doc.name,
      appointmentId: null,
      slots: altSlots,
      slotItems: items,
      checks: [
        `validate_slot(${doc.specialityKey}, ${effectiveDateIso} ${effectiveTime})`,
        "nearest_slots()",
      ],
    },
    null
  );
}
