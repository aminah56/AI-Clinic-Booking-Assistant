import { DateTime } from "luxon";
import { clinicNow } from "@/config/env";
import type { DoctorWithSchedule } from "./clinic";

export const CALENDAR_DAYS = 21;

export interface CalendarDay {
  date: string; // YYYY-MM-DD
  weekday: string; // e.g. "Tuesday"
  isoWeekday: number; // 1..7
  week: "this" | "next" | "later";
  open: boolean;
  doctors: string[]; // doctor IDs working this day
}

/**
 * Builds the 21-day clinic calendar starting from `refNow` (defaults to `clinicNow()`).
 */
export function buildCalendar(
  doctors: DoctorWithSchedule[],
  refNow?: DateTime
): CalendarDay[] {
  const base = (refNow ?? clinicNow()).startOf("day");
  // Current Monday-to-Sunday week boundaries
  const currentWeekMonday = base.minus({ days: base.weekday - 1 });
  const currentWeekSunday = currentWeekMonday.plus({ days: 6 });
  const nextWeekSunday = currentWeekSunday.plus({ days: 7 });

  const days: CalendarDay[] = [];
  for (let i = 0; i < CALENDAR_DAYS; i++) {
    const d = base.plus({ days: i });
    const isoWeekday = d.weekday; // 1 = Mon ... 7 = Sun
    const open = isoWeekday >= 1 && isoWeekday <= 5;
    const week: CalendarDay["week"] =
      d <= currentWeekSunday ? "this" : d <= nextWeekSunday ? "next" : "later";

    const workingDoctors = open
      ? doctors
          .filter((doc) => doc.schedules.some((s) => s.weekday === isoWeekday))
          .map((doc) => doc.id)
      : [];

    days.push({
      date: d.toISODate()!,
      weekday: d.weekdayLong ?? "",
      isoWeekday,
      week,
      open,
      doctors: workingDoctors,
    });
  }

  return days;
}

export function isDateInCalendarWindow(
  dateIso: string,
  refNow?: DateTime
): boolean {
  const base = (refNow ?? clinicNow()).startOf("day");
  const target = DateTime.fromISO(dateIso, { zone: base.zoneName ?? "Asia/Karachi" }).startOf("day");
  if (!target.isValid) return false;
  const diffDays = Math.round(target.diff(base, "days").days);
  return diffDays >= 0 && diffDays < CALENDAR_DAYS;
}
