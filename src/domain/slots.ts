import { DateTime } from "luxon";
import { clinicNow, getConfig } from "@/config/env";
import type { DbClient } from "@/db/client";
import type { DoctorWithSchedule } from "./clinic";
import { buildCalendar } from "./calendar";

export type SlotFailureCode =
  | "CLOSED_DAY"
  | "DOCTOR_OFF_DAY"
  | "OUTSIDE_HOURS"
  | "OFF_GRID"
  | "PAST"
  | "TAKEN";

export type SlotValidationResult =
  | { valid: true; startAtUtc: string; localStart: DateTime }
  | { valid: false; code: SlotFailureCode; localStart: DateTime };

export interface SlotContext {
  refNow?: DateTime;
  bookedStartsUtc: Set<string>;
  timezone?: string;
}

const SLOT_MINUTES = 30;

function parseTimeOnDay(day: DateTime, hhmm: string): DateTime {
  const [h, m] = hhmm.split(":").map(Number);
  return day.set({ hour: h ?? 0, minute: m ?? 0, second: 0, millisecond: 0 });
}

/**
 * Validates a slot against the 6 rules in Section 4.3 in exact priority order:
 * 1. CLOSED_DAY (Sat/Sun)
 * 2. DOCTOR_OFF_DAY
 * 3. OUTSIDE_HOURS (including last-slot check: start + 30 <= end)
 * 4. OFF_GRID (30-min grid from doctor's start time & UTC 1800s grid)
 * 5. PAST (< clinicNow())
 * 6. TAKEN (already BOOKED for that doctor)
 */
export function validateSlot(
  doctor: DoctorWithSchedule,
  startAtUtcIso: string,
  ctx: SlotContext
): SlotValidationResult {
  const zone = ctx.timezone ?? getConfig().CLINIC_TIMEZONE;
  const refNow = (ctx.refNow ?? clinicNow()).setZone(zone);
  const localStart = DateTime.fromISO(startAtUtcIso, { zone: "utc" }).setZone(zone);

  if (!localStart.isValid) {
    return { valid: false, code: "OFF_GRID", localStart };
  }

  const isoWeekday = localStart.weekday;
  // 1. CLOSED_DAY
  if (isoWeekday === 6 || isoWeekday === 7) {
    return { valid: false, code: "CLOSED_DAY", localStart };
  }

  // 2. DOCTOR_OFF_DAY
  const schedule = doctor.schedules.find((s) => s.weekday === isoWeekday);
  if (!schedule) {
    return { valid: false, code: "DOCTOR_OFF_DAY", localStart };
  }

  // 3. OUTSIDE_HOURS
  const windowStart = parseTimeOnDay(localStart, schedule.startTime);
  const windowEnd = parseTimeOnDay(localStart, schedule.endTime);
  const slotEnd = localStart.plus({ minutes: SLOT_MINUTES });

  if (localStart < windowStart || slotEnd > windowEnd) {
    return { valid: false, code: "OUTSIDE_HOURS", localStart };
  }

  // 4. OFF_GRID
  const diffMinutes = localStart.diff(windowStart, "minutes").minutes;
  const epochSec = Math.floor(localStart.toUTC().toSeconds());
  if (
    !Number.isInteger(diffMinutes) ||
    diffMinutes % SLOT_MINUTES !== 0 ||
    epochSec % (SLOT_MINUTES * 60) !== 0
  ) {
    return { valid: false, code: "OFF_GRID", localStart };
  }

  // 5. PAST
  if (localStart < refNow) {
    return { valid: false, code: "PAST", localStart };
  }

  // 6. TAKEN
  const canonicalUtc = localStart.toUTC().toISO()!;
  if (ctx.bookedStartsUtc.has(canonicalUtc)) {
    return { valid: false, code: "TAKEN", localStart };
  }

  return { valid: true, startAtUtc: canonicalUtc, localStart };
}

/**
 * Queries BOOKED appointment start_at timestamps for one doctor in the 21-day window.
 * Uses the (doctor_id, start_at) index.
 */
export async function fetchDoctorBookedStarts(
  doctorId: string,
  db: DbClient,
  refNow?: DateTime
): Promise<Set<string>> {
  const base = (refNow ?? clinicNow()).startOf("day");
  const windowStartUtc = base.toUTC().toISO()!;
  const windowEndUtc = base.plus({ days: 22 }).toUTC().toISO()!;

  const rows = await db<{ start_at: Date }[]>`
    select start_at
    from appointments
    where doctor_id = ${doctorId}
      and status = 'BOOKED'
      and start_at >= ${windowStartUtc}::timestamptz
      and start_at < ${windowEndUtc}::timestamptz
  `;

  const set = new Set<string>();
  for (const r of rows) {
    const iso = DateTime.fromJSDate(new Date(r.start_at), { zone: "utc" }).toISO();
    if (iso) set.add(iso);
  }
  return set;
}

/**
 * Generates all free slots for a single doctor on a given clinic date (YYYY-MM-DD).
 */
export function freeSlotsForDay(
  doctor: DoctorWithSchedule,
  dateIso: string,
  ctx: SlotContext,
  excludeStartUtc?: string | null
): string[] {
  const zone = ctx.timezone ?? getConfig().CLINIC_TIMEZONE;
  const day = DateTime.fromISO(dateIso, { zone }).startOf("day");
  if (!day.isValid) return [];

  const schedule = doctor.schedules.find((s) => s.weekday === day.weekday);
  if (!schedule) return [];

  const windowStart = parseTimeOnDay(day, schedule.startTime);
  const windowEnd = parseTimeOnDay(day, schedule.endTime);

  const slots: string[] = [];
  let cursor = windowStart;
  while (cursor.plus({ minutes: SLOT_MINUTES }) <= windowEnd) {
    const utcIso = cursor.toUTC().toISO()!;
    if (excludeStartUtc && utcIso === excludeStartUtc) {
      cursor = cursor.plus({ minutes: SLOT_MINUTES });
      continue;
    }
    const res = validateSlot(doctor, utcIso, ctx);
    if (res.valid) {
      slots.push(res.startAtUtc);
    }
    cursor = cursor.plus({ minutes: SLOT_MINUTES });
  }
  return slots;
}

/**
 * Returns 3 to 5 nearest free slots per Section 4.4:
 * - Candidate days: doctor's working days within 21-day calendar from clinic date onward,
 *   sorted by distance from requested date (ties -> later day).
 * - On requested day (if working): up to 3 free slots sorted by distance from requestedTime
 *   (or earliest first if no time given).
 * - From each next candidate day: 1 free slot nearest to requestedTime until 5 slots collected.
 * - Sorted chronologically at the end.
 */
export function nearestSlots(params: {
  doctor: DoctorWithSchedule;
  requestedDateIso: string;
  requestedTimeHHmm?: string | null;
  excludeStartUtc?: string | null;
  bookedStartsUtc: Set<string>;
  refNow?: DateTime;
  timezone?: string;
}): string[] {
  const zone = params.timezone ?? getConfig().CLINIC_TIMEZONE;
  const refNow = (params.refNow ?? clinicNow()).setZone(zone);
  const calendar = buildCalendar([params.doctor], refNow);

  const reqDay = DateTime.fromISO(params.requestedDateIso, { zone }).startOf("day");
  const reqMinutes = params.requestedTimeHHmm
    ? toMinutes(params.requestedTimeHHmm)
    : null;

  const candidateDays = calendar
    .filter((d) => d.open && d.doctors.includes(params.doctor.id))
    .map((d) => {
      const dt = DateTime.fromISO(d.date, { zone }).startOf("day");
      const signedDiff = Math.round(dt.diff(reqDay, "days").days);
      return { date: d.date, signedDiff, absDiff: Math.abs(signedDiff) };
    })
    .sort((a, b) => {
      if (a.absDiff !== b.absDiff) return a.absDiff - b.absDiff;
      // Ties go to the later day
      return b.signedDiff - a.signedDiff;
    });

  const ctx: SlotContext = {
    refNow,
    bookedStartsUtc: params.bookedStartsUtc,
    timezone: zone,
  };

  const sortDaySlotsByTimePreference = (slotUtcs: string[]): string[] => {
    return [...slotUtcs].sort((a, b) => {
      const la = DateTime.fromISO(a, { zone: "utc" }).setZone(zone);
      const lb = DateTime.fromISO(b, { zone: "utc" }).setZone(zone);
      if (reqMinutes === null) {
        return la.toMillis() - lb.toMillis();
      }
      const ma = la.hour * 60 + la.minute;
      const mb = lb.hour * 60 + lb.minute;
      const da = Math.abs(ma - reqMinutes);
      const db = Math.abs(mb - reqMinutes);
      if (da !== db) return da - db;
      return ma - mb;
    });
  };

  const collected: string[] = [];
  const collectedSet = new Set<string>();

  for (const day of candidateDays) {
    if (collected.length >= 5) break;
    const free = freeSlotsForDay(
      params.doctor,
      day.date,
      ctx,
      params.excludeStartUtc
    );
    if (free.length === 0) continue;

    const ordered = sortDaySlotsByTimePreference(free);
    const isRequestedDay = day.date === params.requestedDateIso;
    const takeLimit = isRequestedDay ? Math.min(3, 5 - collected.length) : 1;

    for (let i = 0; i < Math.min(takeLimit, ordered.length); i++) {
      const slot = ordered[i]!;
      if (!collectedSet.has(slot)) {
        collectedSet.add(slot);
        collected.push(slot);
      }
      if (collected.length >= 5) break;
    }
  }

  return collected.sort(
    (a, b) =>
      DateTime.fromISO(a, { zone: "utc" }).toMillis() -
      DateTime.fromISO(b, { zone: "utc" }).toMillis()
  );
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
