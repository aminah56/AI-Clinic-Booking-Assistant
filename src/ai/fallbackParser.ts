import { DateTime } from "luxon";
import type { SpecialityKey } from "@/domain/clinic";
import { resolveTargetDatePhrase, resolveTimePhrase } from "@/domain/dates";
import type { InterpreterOutput } from "./schema";

export interface FallbackContext {
  refNow: DateTime;
  myAppointments: Array<{
    id: string;
    doctorId: string;
    doctorName: string;
    specialityKey: SpecialityKey;
    startAtUtc: string;
  }>;
  lastOffer?: {
    type: "BOOK" | "RESCHEDULE";
    doctorId: string;
    appointmentId: string | null;
    slots: string[];
  } | null;
}

/**
 * Deterministic rule-based interpreter for English & Roman Urdu.
 * Used when no LLM API key is configured or if the LLM fails/times out.
 */
export function fallbackParseMessage(
  rawText: string,
  ctx: FallbackContext
): InterpreterOutput {
  const text = rawText.toLowerCase().trim();

  // Detect speciality / doctor hint
  let specialityKey: SpecialityKey | null = null;
  let doctorName: string | null = null;

  if (/\b(nadia|gp|general physician|general|physician|fever|bukhar|cough|khansi|flu|checkup|check-up)\b/.test(text)) {
    specialityKey = "gp";
    if (text.includes("nadia")) doctorName = "Dr. Nadia Rehman";
  } else if (/\b(kashif|dentist|dental|tooth|teeth|daant|dant|cavity)\b/.test(text)) {
    specialityKey = "dentist";
    if (text.includes("kashif")) doctorName = "Dr. Kashif Mir";
  } else if (/\b(amna|paediatrician|pediatrician|paed|ped|child|children|kids|baby|bacha|bachay|bachon|beti|beta)\b/.test(text)) {
    specialityKey = "paediatrician";
    if (text.includes("amna")) doctorName = "Dr. Amna Farooq";
  }

  const dateRes = resolveTargetDatePhrase(text, ctx.refNow);
  const timeHHmm = resolveTimePhrase(text);

  // Check if user is listing appointments
  if (
    /\b(my appointments?|show appointments?|meri appointment|mera appointment|kab hai|what.*booked|when is my)\b/.test(
      text
    ) &&
    !/\b(cancel|reschedule|move|shift|change|book)\b/.test(text)
  ) {
    return {
      intent: "LIST_MY_APPOINTMENTS",
      specialityKey,
      doctorName,
      datePhrase: null,
      resolvedDateIso: null,
      timeHHmm: null,
      appointmentId: null,
      clarificationQuestion: null,
    };
  }

  // Check if answering an earlier slot offer (e.g. "11:30 is fine", "11:30", "first one", "Friday 11:30")
  if (
    ctx.lastOffer &&
    ctx.lastOffer.slots.length > 0 &&
    (timeHHmm !== null || dateRes.dateIso !== null) &&
    !/\b(cancel|khatam|available|free|slots?|khaali)\b/.test(text)
  ) {
    const zone = ctx.refNow.zoneName ?? "Asia/Karachi";
    const matchedSlot = ctx.lastOffer.slots.find((utcIso) => {
      const local = DateTime.fromISO(utcIso, { zone: "utc" }).setZone(zone);
      const dateMatch = !dateRes.dateIso || local.toISODate() === dateRes.dateIso;
      const timeMatch = !timeHHmm || local.toFormat("HH:mm") === timeHHmm;
      return dateMatch && timeMatch;
    });

    if (matchedSlot) {
      const local = DateTime.fromISO(matchedSlot, { zone: "utc" }).setZone(zone);
      return {
        intent: ctx.lastOffer.type,
        specialityKey,
        doctorName,
        datePhrase: text,
        resolvedDateIso: local.toISODate(),
        timeHHmm: local.toFormat("HH:mm"),
        appointmentId: ctx.lastOffer.appointmentId,
        clarificationQuestion: null,
      };
    }
  }

  // Determine intent keywords
  const isCancel = /\b(cancel|khatam|nahi aana|nhi aana|remove|drop)\b/.test(text);
  const isReschedule =
    /\b(reschedule|move|shift|change|postpone|aage|peeche|kar do|kardo|kar dein|instead|same time)\b/.test(
      text
    );
  const isCheckSlots =
    /\b(free|available|availability|slots?|open|khaali|khali|timing|hours|kab)\b/.test(
      text
    ) && !/\b(book|schedule|reserve|fix|chahiye|karna|kar do)\b/.test(text);
  const isBook =
    /\b(book|schedule|appointment|see|visit|chahiye|milna|dikha|dikhaana|karwana)\b/.test(
      text
    );

  // Match an existing appointment when cancelling or rescheduling
  let matchedAppointmentId: string | null = null;
  if (ctx.myAppointments.length === 1) {
    matchedAppointmentId = ctx.myAppointments[0]!.id;
  } else if (ctx.myAppointments.length > 1 && specialityKey) {
    const found = ctx.myAppointments.find((a) => a.specialityKey === specialityKey);
    if (found) matchedAppointmentId = found.id;
  }

  if (isCancel) {
    return {
      intent: "CANCEL",
      specialityKey,
      doctorName,
      datePhrase: dateRes.dateIso ? text : null,
      resolvedDateIso: dateRes.dateIso,
      timeHHmm,
      appointmentId: matchedAppointmentId,
      clarificationQuestion: null,
    };
  }

  if (isReschedule) {
    // Handle "same time" from current appointment
    let resolvedTime = timeHHmm;
    if (!resolvedTime && /\b(same time|usi waqt|wahi time|wohi time)\b/.test(text)) {
      const targetAppt =
        ctx.myAppointments.find((a) => a.id === matchedAppointmentId) ??
        ctx.myAppointments[0];
      if (targetAppt) {
        const zone = ctx.refNow.zoneName ?? "Asia/Karachi";
        resolvedTime = DateTime.fromISO(targetAppt.startAtUtc, { zone: "utc" })
          .setZone(zone)
          .toFormat("HH:mm");
      }
    }

    return {
      intent: "RESCHEDULE",
      specialityKey,
      doctorName,
      datePhrase: dateRes.dateIso ? text : null,
      resolvedDateIso: dateRes.dateIso,
      timeHHmm: resolvedTime,
      appointmentId: matchedAppointmentId,
      clarificationQuestion: null,
    };
  }

  if (isCheckSlots) {
    return {
      intent: "CHECK_SLOTS",
      specialityKey,
      doctorName,
      datePhrase: dateRes.dateIso ? text : null,
      resolvedDateIso: dateRes.dateIso,
      timeHHmm,
      appointmentId: null,
      clarificationQuestion: null,
    };
  }

  if (isBook || specialityKey || dateRes.dateIso || timeHHmm) {
    return {
      intent: "BOOK",
      specialityKey,
      doctorName,
      datePhrase: dateRes.dateIso ? text : null,
      resolvedDateIso: dateRes.dateIso,
      timeHHmm,
      appointmentId: null,
      clarificationQuestion: null,
    };
  }

  return {
    intent: "CLARIFY",
    specialityKey: null,
    doctorName: null,
    datePhrase: null,
    resolvedDateIso: null,
    timeHHmm: null,
    appointmentId: null,
    clarificationQuestion:
      "I can help you book, reschedule, cancel, or check open slots with our GP (Dr. Nadia), Dentist (Dr. Kashif), or Paediatrician (Dr. Amna). What would you like to do?",
  };
}
