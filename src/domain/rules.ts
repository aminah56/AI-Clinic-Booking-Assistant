import { DateTime } from "luxon";
import { clinicNow, getConfig, now } from "@/config/env";
import { getSql, type DbClient } from "@/db/client";
import { getDoctorById, type DoctorWithSchedule } from "./clinic";
import { isDateInCalendarWindow } from "./calendar";
import {
  fetchDoctorBookedStarts,
  validateSlot,
  type SlotFailureCode,
} from "./slots";

export type PendingType = "BOOK" | "RESCHEDULE" | "CANCEL";

export interface PendingActionRecord {
  id: string;
  patientId: string;
  type: PendingType;
  appointmentId: string | null;
  doctorId: string | null;
  oldStartAt: string | null;
  newStartAt: string | null;
  status: "PENDING" | "CONFIRMED" | "CANCELLED" | "EXPIRED";
  expiresAt: string;
}

export interface ProposeResult {
  ok: true;
  pendingAction: PendingActionRecord;
}

export interface ProposeFailure {
  ok: false;
  code:
    | SlotFailureCode
    | "OUT_OF_WINDOW"
    | "APPOINTMENT_NOT_FOUND"
    | "NO_CHANGE"
    | "DOCTOR_NOT_FOUND";
  doctor?: DoctorWithSchedule;
}

const PENDING_TTL_MINUTES = 10;

export async function expireStalePendingActions(
  patientId: string,
  db: DbClient
): Promise<void> {
  const currentUtc = now().toISO()!;
  await db`
    update pending_actions
    set status = 'EXPIRED', resolved_at = ${currentUtc}::timestamptz
    where patient_id = ${patientId}
      and status = 'PENDING'
      and expires_at <= ${currentUtc}::timestamptz
  `;
}

export async function getActivePendingAction(
  patientId: string,
  db?: DbClient
): Promise<PendingActionRecord | null> {
  const sql = db ?? getSql();
  await expireStalePendingActions(patientId, sql);
  const currentUtc = now().toISO()!;

  const rows = await sql<{
    id: string;
    patient_id: string;
    type: PendingType;
    appointment_id: string | null;
    doctor_id: string | null;
    old_start_at: Date | null;
    new_start_at: Date | null;
    status: "PENDING" | "CONFIRMED" | "CANCELLED" | "EXPIRED";
    expires_at: Date;
  }[]>`
    select id, patient_id, type, appointment_id, doctor_id, old_start_at, new_start_at, status, expires_at
    from pending_actions
    where patient_id = ${patientId}
      and status = 'PENDING'
      and expires_at > ${currentUtc}::timestamptz
    limit 1
  `;

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    patientId: row.patient_id,
    type: row.type,
    appointmentId: row.appointment_id,
    doctorId: row.doctor_id,
    oldStartAt: row.old_start_at
      ? DateTime.fromJSDate(new Date(row.old_start_at), { zone: "utc" }).toISO()
      : null,
    newStartAt: row.new_start_at
      ? DateTime.fromJSDate(new Date(row.new_start_at), { zone: "utc" }).toISO()
      : null,
    status: row.status,
    expiresAt: DateTime.fromJSDate(new Date(row.expires_at), { zone: "utc" }).toISO()!,
  };
}

export async function proposeBooking(params: {
  patientId: string;
  doctorId: string;
  startAtUtc: string;
  db?: DbClient;
}): Promise<ProposeResult | ProposeFailure> {
  const rootDb = params.db ?? getSql();
  const cfg = getConfig();
  const refNow = clinicNow();

  const doctor = await getDoctorById(params.doctorId, rootDb);
  if (!doctor) {
    return { ok: false, code: "DOCTOR_NOT_FOUND" };
  }

  const localDate = DateTime.fromISO(params.startAtUtc, { zone: "utc" })
    .setZone(cfg.CLINIC_TIMEZONE)
    .toISODate();
  if (!localDate || !isDateInCalendarWindow(localDate, refNow)) {
    return { ok: false, code: "OUT_OF_WINDOW", doctor };
  }

  const booked = await fetchDoctorBookedStarts(doctor.id, rootDb, refNow);
  const validation = validateSlot(doctor, params.startAtUtc, {
    refNow,
    bookedStartsUtc: booked,
    timezone: cfg.CLINIC_TIMEZONE,
  });
  if (!validation.valid) {
    return { ok: false, code: validation.code, doctor };
  }

  const expiresAt = now().plus({ minutes: PENDING_TTL_MINUTES }).toISO()!;
  const resolvedAt = now().toISO()!;

  const insertPending = async (tx: DbClient): Promise<PendingActionRecord> => {
    await tx`
      update pending_actions
      set status = 'CANCELLED', resolved_at = ${resolvedAt}::timestamptz
      where patient_id = ${params.patientId} and status = 'PENDING'
    `;
    const rows = await tx<{
      id: string;
      expires_at: Date;
    }[]>`
      insert into pending_actions (
        patient_id, type, appointment_id, doctor_id, old_start_at, new_start_at, status, expires_at
      ) values (
        ${params.patientId}, 'BOOK', null, ${doctor.id}, null, ${validation.startAtUtc}::timestamptz, 'PENDING', ${expiresAt}::timestamptz
      )
      returning id, expires_at
    `;
    return {
      id: rows[0]!.id,
      patientId: params.patientId,
      type: "BOOK",
      appointmentId: null,
      doctorId: doctor.id,
      oldStartAt: null,
      newStartAt: validation.startAtUtc,
      status: "PENDING",
      expiresAt,
    };
  };

  const pendingAction =
    "begin" in rootDb && typeof rootDb.begin === "function"
      ? await (rootDb as ReturnType<typeof getSql>).begin(insertPending)
      : await insertPending(rootDb);

  return { ok: true, pendingAction };
}

export async function proposeReschedule(params: {
  patientId: string;
  appointmentId: string;
  newStartAtUtc: string;
  db?: DbClient;
}): Promise<ProposeResult | ProposeFailure> {
  const rootDb = params.db ?? getSql();
  const cfg = getConfig();
  const refNow = clinicNow();

  const appts = await rootDb<{
    id: string;
    doctor_id: string;
    start_at: Date;
    status: string;
  }[]>`
    select id, doctor_id, start_at, status
    from appointments
    where id = ${params.appointmentId}
      and patient_id = ${params.patientId}
      and status = 'BOOKED'
    limit 1
  `;

  const appt = appts[0];
  if (!appt) {
    return { ok: false, code: "APPOINTMENT_NOT_FOUND" };
  }

  const doctor = await getDoctorById(appt.doctor_id, rootDb);
  if (!doctor) {
    return { ok: false, code: "DOCTOR_NOT_FOUND" };
  }

  const oldStartAtUtc = DateTime.fromJSDate(new Date(appt.start_at), {
    zone: "utc",
  }).toISO()!;

  const canonicalNew = DateTime.fromISO(params.newStartAtUtc, { zone: "utc" }).toISO();
  if (canonicalNew === oldStartAtUtc) {
    return { ok: false, code: "NO_CHANGE", doctor };
  }

  const localDate = DateTime.fromISO(params.newStartAtUtc, { zone: "utc" })
    .setZone(cfg.CLINIC_TIMEZONE)
    .toISODate();
  if (!localDate || !isDateInCalendarWindow(localDate, refNow)) {
    return { ok: false, code: "OUT_OF_WINDOW", doctor };
  }

  const booked = await fetchDoctorBookedStarts(doctor.id, rootDb, refNow);
  const validation = validateSlot(doctor, params.newStartAtUtc, {
    refNow,
    bookedStartsUtc: booked,
    timezone: cfg.CLINIC_TIMEZONE,
  });
  if (!validation.valid) {
    return { ok: false, code: validation.code, doctor };
  }

  const expiresAt = now().plus({ minutes: PENDING_TTL_MINUTES }).toISO()!;
  const resolvedAt = now().toISO()!;

  const insertPending = async (tx: DbClient): Promise<PendingActionRecord> => {
    await tx`
      update pending_actions
      set status = 'CANCELLED', resolved_at = ${resolvedAt}::timestamptz
      where patient_id = ${params.patientId} and status = 'PENDING'
    `;
    const rows = await tx<{ id: string }[]>`
      insert into pending_actions (
        patient_id, type, appointment_id, doctor_id, old_start_at, new_start_at, status, expires_at
      ) values (
        ${params.patientId}, 'RESCHEDULE', ${appt.id}, ${doctor.id}, ${oldStartAtUtc}::timestamptz, ${validation.startAtUtc}::timestamptz, 'PENDING', ${expiresAt}::timestamptz
      )
      returning id
    `;
    return {
      id: rows[0]!.id,
      patientId: params.patientId,
      type: "RESCHEDULE",
      appointmentId: appt.id,
      doctorId: doctor.id,
      oldStartAt: oldStartAtUtc,
      newStartAt: validation.startAtUtc,
      status: "PENDING",
      expiresAt,
    };
  };

  const pendingAction =
    "begin" in rootDb && typeof rootDb.begin === "function"
      ? await (rootDb as ReturnType<typeof getSql>).begin(insertPending)
      : await insertPending(rootDb);

  return { ok: true, pendingAction };
}

export async function proposeCancel(params: {
  patientId: string;
  appointmentId: string;
  db?: DbClient;
}): Promise<ProposeResult | ProposeFailure> {
  const rootDb = params.db ?? getSql();

  const appts = await rootDb<{
    id: string;
    doctor_id: string;
    start_at: Date;
    status: string;
  }[]>`
    select id, doctor_id, start_at, status
    from appointments
    where id = ${params.appointmentId}
      and patient_id = ${params.patientId}
      and status = 'BOOKED'
    limit 1
  `;

  const appt = appts[0];
  if (!appt) {
    return { ok: false, code: "APPOINTMENT_NOT_FOUND" };
  }

  const oldStartAtUtc = DateTime.fromJSDate(new Date(appt.start_at), {
    zone: "utc",
  }).toISO()!;
  const expiresAt = now().plus({ minutes: PENDING_TTL_MINUTES }).toISO()!;
  const resolvedAt = now().toISO()!;

  const insertPending = async (tx: DbClient): Promise<PendingActionRecord> => {
    await tx`
      update pending_actions
      set status = 'CANCELLED', resolved_at = ${resolvedAt}::timestamptz
      where patient_id = ${params.patientId} and status = 'PENDING'
    `;
    const rows = await tx<{ id: string }[]>`
      insert into pending_actions (
        patient_id, type, appointment_id, doctor_id, old_start_at, new_start_at, status, expires_at
      ) values (
        ${params.patientId}, 'CANCEL', ${appt.id}, ${appt.doctor_id}, ${oldStartAtUtc}::timestamptz, null, 'PENDING', ${expiresAt}::timestamptz
      )
      returning id
    `;
    return {
      id: rows[0]!.id,
      patientId: params.patientId,
      type: "CANCEL",
      appointmentId: appt.id,
      doctorId: appt.doctor_id,
      oldStartAt: oldStartAtUtc,
      newStartAt: null,
      status: "PENDING",
      expiresAt,
    };
  };

  const pendingAction =
    "begin" in rootDb && typeof rootDb.begin === "function"
      ? await (rootDb as ReturnType<typeof getSql>).begin(insertPending)
      : await insertPending(rootDb);

  return { ok: true, pendingAction };
}

export type ConfirmResult =
  | {
      ok: true;
      action: PendingType;
      appointmentId: string;
    }
  | {
      ok: false;
      code:
        | "NOT_FOUND"
        | "EXPIRED"
        | "STALE_APPOINTMENT"
        | "SLOT_TAKEN"
        | "INVALID_SLOT";
      message: string;
    };

export async function confirmPendingAction(params: {
  patientId: string;
  pendingActionId: string;
  db?: ReturnType<typeof getSql>;
}): Promise<ConfirmResult> {
  const sql = params.db ?? getSql();
  const cfg = getConfig();
  const refNow = clinicNow();
  const realNowIso = now().toISO()!;

  try {
    return await sql.begin(async (tx) => {
      const pendingRows = await tx<{
        id: string;
        patient_id: string;
        type: PendingType;
        appointment_id: string | null;
        doctor_id: string | null;
        old_start_at: Date | null;
        new_start_at: Date | null;
        status: string;
        expires_at: Date;
      }[]>`
        select id, patient_id, type, appointment_id, doctor_id, old_start_at, new_start_at, status, expires_at
        from pending_actions
        where id = ${params.pendingActionId}
          and patient_id = ${params.patientId}
        for update
      `;

      const pending = pendingRows[0];
      if (!pending || pending.status !== "PENDING") {
        return {
          ok: false,
          code: "NOT_FOUND",
          message: "No active pending action was found to confirm.",
        };
      }

      const expiresAt = DateTime.fromJSDate(new Date(pending.expires_at), {
        zone: "utc",
      });
      if (expiresAt <= now()) {
        await tx`
          update pending_actions
          set status = 'EXPIRED', resolved_at = ${realNowIso}::timestamptz
          where id = ${pending.id}
        `;
        return {
          ok: false,
          code: "EXPIRED",
          message: "This proposal has expired. Please ask again to check live availability.",
        };
      }

      if (pending.type === "BOOK") {
        const doctor = await getDoctorById(pending.doctor_id!, tx);
        if (!doctor) {
          return {
            ok: false,
            code: "INVALID_SLOT",
            message: "Selected doctor is no longer available.",
          };
        }
        const newStartIso = DateTime.fromJSDate(new Date(pending.new_start_at!), {
          zone: "utc",
        }).toISO()!;
        const booked = await fetchDoctorBookedStarts(doctor.id, tx, refNow);
        const validation = validateSlot(doctor, newStartIso, {
          refNow,
          bookedStartsUtc: booked,
          timezone: cfg.CLINIC_TIMEZONE,
        });
        if (!validation.valid) {
          return {
            ok: false,
            code: validation.code === "TAKEN" ? "SLOT_TAKEN" : "INVALID_SLOT",
            message:
              validation.code === "TAKEN"
                ? "Sorry, that slot was just taken by another patient. Please request a new slot."
                : "That slot is no longer valid.",
          };
        }

        const inserted = await tx<{ id: string }[]>`
          insert into appointments (clinic_id, doctor_id, patient_id, start_at, status)
          values (${doctor.clinicId}, ${doctor.id}, ${params.patientId}, ${validation.startAtUtc}::timestamptz, 'BOOKED')
          returning id
        `;
        const appointmentId = inserted[0]!.id;

        await tx`
          insert into change_log (appointment_id, action, old_start_at, new_start_at, actor_id, actor_role)
          values (${appointmentId}, 'BOOKED', null, ${validation.startAtUtc}::timestamptz, ${params.patientId}, 'PATIENT')
        `;
        await tx`
          update pending_actions
          set status = 'CONFIRMED', resolved_at = ${realNowIso}::timestamptz
          where id = ${pending.id}
        `;
        return { ok: true, action: "BOOK", appointmentId };
      }

      if (pending.type === "RESCHEDULE") {
        const apptRows = await tx<{
          id: string;
          doctor_id: string;
          patient_id: string;
          start_at: Date;
          status: string;
        }[]>`
          select id, doctor_id, patient_id, start_at, status
          from appointments
          where id = ${pending.appointment_id!}
            and patient_id = ${params.patientId}
          for update
        `;
        const appt = apptRows[0];
        const currentStartIso = appt
          ? DateTime.fromJSDate(new Date(appt.start_at), { zone: "utc" }).toISO()
          : null;
        const expectedOldIso = DateTime.fromJSDate(
          new Date(pending.old_start_at!),
          { zone: "utc" }
        ).toISO();

        if (
          !appt ||
          appt.status !== "BOOKED" ||
          currentStartIso !== expectedOldIso
        ) {
          await tx`
            update pending_actions
            set status = 'EXPIRED', resolved_at = ${realNowIso}::timestamptz
            where id = ${pending.id}
          `;
          return {
            ok: false,
            code: "STALE_APPOINTMENT",
            message: "Your appointment changed before confirmation. Please check your schedule again.",
          };
        }

        const doctor = await getDoctorById(appt.doctor_id, tx);
        if (!doctor) {
          return {
            ok: false,
            code: "INVALID_SLOT",
            message: "Doctor not found.",
          };
        }

        const newStartIso = DateTime.fromJSDate(new Date(pending.new_start_at!), {
          zone: "utc",
        }).toISO()!;
        const booked = await fetchDoctorBookedStarts(doctor.id, tx, refNow);
        const validation = validateSlot(doctor, newStartIso, {
          refNow,
          bookedStartsUtc: booked,
          timezone: cfg.CLINIC_TIMEZONE,
        });
        if (!validation.valid) {
          return {
            ok: false,
            code: validation.code === "TAKEN" ? "SLOT_TAKEN" : "INVALID_SLOT",
            message:
              validation.code === "TAKEN"
                ? "Sorry, that slot was just taken. Please pick another slot."
                : "That slot is no longer valid.",
          };
        }

        await tx`
          update appointments
          set start_at = ${validation.startAtUtc}::timestamptz, updated_at = ${realNowIso}::timestamptz
          where id = ${appt.id}
        `;
        await tx`
          insert into change_log (appointment_id, action, old_start_at, new_start_at, actor_id, actor_role)
          values (${appt.id}, 'RESCHEDULED', ${expectedOldIso}::timestamptz, ${validation.startAtUtc}::timestamptz, ${params.patientId}, 'PATIENT')
        `;
        await tx`
          update pending_actions
          set status = 'CONFIRMED', resolved_at = ${realNowIso}::timestamptz
          where id = ${pending.id}
        `;
        return { ok: true, action: "RESCHEDULE", appointmentId: appt.id };
      }

      // CANCEL
      const apptRows = await tx<{
        id: string;
        start_at: Date;
        status: string;
      }[]>`
        select id, start_at, status
        from appointments
        where id = ${pending.appointment_id!}
          and patient_id = ${params.patientId}
        for update
      `;
      const appt = apptRows[0];
      const currentStartIso = appt
        ? DateTime.fromJSDate(new Date(appt.start_at), { zone: "utc" }).toISO()
        : null;
      const expectedOldIso = DateTime.fromJSDate(
        new Date(pending.old_start_at!),
        { zone: "utc" }
      ).toISO();

      if (
        !appt ||
        appt.status !== "BOOKED" ||
        currentStartIso !== expectedOldIso
      ) {
        await tx`
          update pending_actions
          set status = 'EXPIRED', resolved_at = ${realNowIso}::timestamptz
          where id = ${pending.id}
        `;
        return {
          ok: false,
          code: "STALE_APPOINTMENT",
          message: "Your appointment was already updated or cancelled.",
        };
      }

      await tx`
        update appointments
        set status = 'CANCELLED', updated_at = ${realNowIso}::timestamptz
        where id = ${appt.id}
      `;
      await tx`
        insert into change_log (appointment_id, action, old_start_at, new_start_at, actor_id, actor_role)
        values (${appt.id}, 'CANCELLED', ${expectedOldIso}::timestamptz, null, ${params.patientId}, 'PATIENT')
      `;
      await tx`
        update pending_actions
        set status = 'CONFIRMED', resolved_at = ${realNowIso}::timestamptz
        where id = ${pending.id}
      `;
      return { ok: true, action: "CANCEL", appointmentId: appt.id };
    });
  } catch (err: unknown) {
    const pgCode =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : "";
    if (pgCode === "23505") {
      return {
        ok: false,
        code: "SLOT_TAKEN",
        message: "Sorry, that slot was just booked by another patient. Please pick another time.",
      };
    }
    throw err;
  }
}

export async function cancelPendingAction(params: {
  patientId: string;
  pendingActionId: string;
  db?: DbClient;
}): Promise<boolean> {
  const sql = params.db ?? getSql();
  const realNowIso = now().toISO()!;
  const rows = await sql<{ id: string }[]>`
    update pending_actions
    set status = 'CANCELLED', resolved_at = ${realNowIso}::timestamptz
    where id = ${params.pendingActionId}
      and patient_id = ${params.patientId}
      and status = 'PENDING'
    returning id
  `;
  return rows.length > 0;
}
