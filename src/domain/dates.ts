import { DateTime } from "luxon";
import { clinicNow } from "@/config/env";
import { CALENDAR_DAYS } from "./calendar";

const WEEKDAY_MAP: Record<string, number> = {
  monday: 1,
  mon: 1,
  peer: 1,
  pir: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  mangal: 2,
  wednesday: 3,
  wed: 3,
  budh: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  jumerat: 4,
  jumeraat: 4,
  friday: 5,
  fri: 5,
  juma: 5,
  jumma: 5,
  saturday: 6,
  sat: 6,
  hafta: 6,
  sunday: 7,
  sun: 7,
  itwar: 7,
  aitwar: 7,
};

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export interface DateResolution {
  dateIso: string | null; // YYYY-MM-DD
  outOfWindow: boolean;
  inPast: boolean;
}

/**
 * Resolves English or Roman Urdu date expressions deterministically from `clinicNow()`.
 * Follows Section 4.2 rules strictly.
 */
export function resolveDatePhrase(
  input: string,
  refNow?: DateTime
): DateResolution {
  const base = (refNow ?? clinicNow()).startOf("day");
  const zone = base.zoneName ?? "Asia/Karachi";
  const text = input.toLowerCase().trim();

  let target: DateTime | null = null;

  // 1. ISO date YYYY-MM-DD
  const isoMatch = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const candidate = DateTime.fromISO(isoMatch[0], { zone }).startOf("day");
    if (candidate.isValid) target = candidate;
  }

  // 2. Day after tomorrow / parson / parso (check before tomorrow/kal!)
  if (
    !target &&
    /\b(day after tomorrow|parson|parso)\b/.test(text)
  ) {
    target = base.plus({ days: 2 });
  }

  // 3. Yesterday -> past date
  if (!target && /\byesterday\b/.test(text)) {
    target = base.minus({ days: 1 });
  }

  // 4. Today / aaj
  if (!target && /\b(today|aaj)\b/.test(text)) {
    target = base;
  }

  // 4. Tomorrow / kal
  if (!target && /\b(tomorrow|kal)\b/.test(text)) {
    target = base.plus({ days: 1 });
  }

  // 5. "next <weekday>" or "agle <weekday>" -> following Monday-to-Sunday week
  if (!target) {
    const nextMatch = text.match(
      /\b(?:next|agle|aglay|agli)\s+(monday|mon|peer|pir|tuesday|tue|tues|mangal|wednesday|wed|budh|thursday|thu|thur|thurs|jumerat|jumeraat|friday|fri|juma|jumma|saturday|sat|hafta|sunday|sun|itwar|aitwar)\b/
    );
    if (nextMatch?.[1]) {
      const targetWd = WEEKDAY_MAP[nextMatch[1]];
      if (targetWd) {
        const currentWeekMonday = base.minus({ days: base.weekday - 1 });
        const nextWeekMonday = currentWeekMonday.plus({ weeks: 1 });
        target = nextWeekMonday.plus({ days: targetWd - 1 });
      }
    }
  }

  // 6. Explicit date like "18 Dec", "18 December", "Dec 18", "18/12"
  if (!target) {
    const dmyText = text.match(
      /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)(?:\s+(\d{4}))?\b/
    );
    const mdyText = text.match(
      /\b(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?\b/
    );
    const slashMatch = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);

    if (dmyText) {
      const day = Number(dmyText[1]);
      const month = MONTH_MAP[dmyText[2]!]!;
      const explicitYear = dmyText[3] ? Number(dmyText[3]) : null;
      target = pickNonPastDate(day, month, explicitYear, base, zone);
    } else if (mdyText) {
      const month = MONTH_MAP[mdyText[1]!]!;
      const day = Number(mdyText[2]);
      const explicitYear = mdyText[3] ? Number(mdyText[3]) : null;
      target = pickNonPastDate(day, month, explicitYear, base, zone);
    } else if (slashMatch) {
      const day = Number(slashMatch[1]);
      const month = Number(slashMatch[2]);
      const explicitYear = slashMatch[3] ? Number(slashMatch[3]) : null;
      target = pickNonPastDate(day, month, explicitYear, base, zone);
    }
  }

  // 7. Bare weekday ("Friday", "Tuesday", "Saturday", "jumma") -> next occurrence strictly after today
  if (!target) {
    const wdRegex =
      /\b(monday|mon|peer|pir|tuesday|tue|tues|mangal|wednesday|wed|budh|thursday|thu|thur|thurs|jumerat|jumeraat|friday|fri|juma|jumma|saturday|sat|hafta|sunday|sun|itwar|aitwar)\b/;
    const wdMatch = text.match(wdRegex);
    if (wdMatch?.[1]) {
      const targetWd = WEEKDAY_MAP[wdMatch[1]]!;
      let delta = (targetWd - base.weekday + 7) % 7;
      if (delta === 0) delta = 7; // bare "Tuesday" on Tuesday means next Tuesday
      target = base.plus({ days: delta });
    }
  }

  if (!target || !target.isValid) {
    return { dateIso: null, outOfWindow: false, inPast: false };
  }

  const diffDays = Math.round(target.diff(base, "days").days);
  if (diffDays < 0) {
    return { dateIso: target.toISODate(), outOfWindow: false, inPast: true };
  }
  if (diffDays >= CALENDAR_DAYS) {
    return { dateIso: target.toISODate(), outOfWindow: true, inPast: false };
  }
  return { dateIso: target.toISODate(), outOfWindow: false, inPast: false };
}

/**
 * For sentences containing multiple date references (e.g. "Parson busy hoon, Friday 11:30 kar do"
 * or "I'm busy the day after tomorrow, move to Friday"), extracts the intended target date.
 */
export function resolveTargetDatePhrase(
  input: string,
  refNow?: DateTime
): DateResolution {
  const clauses = input
    .split(/[,;.]|\b(?:to|instead|move to|shift to)\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  if (clauses.length > 1) {
    // Prefer the last clause that resolves to a valid date and doesn't say "busy" / "can't" / "nahi"
    for (let i = clauses.length - 1; i >= 0; i--) {
      const c = clauses[i]!;
      if (/\b(busy|can'?t|cannot|unavailable|nahi|nhi)\b/i.test(c)) continue;
      const res = resolveDatePhrase(c, refNow);
      if (res.dateIso || res.outOfWindow) return res;
    }
  }

  return resolveDatePhrase(input, refNow);
}

function pickNonPastDate(
  day: number,
  month: number,
  explicitYear: number | null,
  base: DateTime,
  zone: string
): DateTime | null {
  if (explicitYear) {
    const dt = DateTime.fromObject({ year: explicitYear, month, day }, { zone }).startOf("day");
    return dt.isValid ? dt : null;
  }
  const thisYear = DateTime.fromObject({ year: base.year, month, day }, { zone }).startOf("day");
  if (thisYear.isValid && thisYear >= base) {
    return thisYear;
  }
  const nextYear = DateTime.fromObject({ year: base.year + 1, month, day }, { zone }).startOf("day");
  if (nextYear.isValid) return nextYear;
  return thisYear.isValid ? thisYear : null;
}

/**
 * Extracts a time string ("HH:mm") from English or Roman Urdu text.
 */
export function resolveTimePhrase(input: string): string | null {
  const text = input.toLowerCase().trim();

  // Match HH:MM with optional am/pm
  const colonMatch = text.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/);
  if (colonMatch) {
    let hour = Number(colonMatch[1]);
    const minute = Number(colonMatch[2]);
    const meridiem = colonMatch[3];
    if (minute < 0 || minute > 59 || hour > 23) return null;
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (!meridiem && hour >= 1 && hour <= 6) {
      // Clinic operates 10:00-18:00; 1:30..6:30 without am/pm means 13:30..18:30
      hour += 12;
    }
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }

  // Match explicit "4 pm", "11 am", "4 baje", "at 4", "shaam 4", "subah 11"
  const explicitMatch = text.match(
    /(?:\b(?:at|around|shaam|sham|dopehar|subah|subha)\s+)?(\d{1,2})\s*(am|pm|baje|bj)\b|\b(?:at|around|shaam|sham|dopehar|subah|subha)\s+(\d{1,2})\b/
  );
  if (explicitMatch) {
    const rawHour = Number(explicitMatch[1] ?? explicitMatch[3]);
    const meridiem = explicitMatch[2];
    if (rawHour < 0 || rawHour > 23) return null;
    let hour = rawHour;
    if (meridiem === "pm" && hour < 12) hour += 12;
    else if (meridiem === "am" && hour === 12) hour = 0;
    else if (hour >= 1 && hour <= 6) {
      hour += 12;
    }
    return `${String(hour).padStart(2, "0")}:00`;
  }

  return null;
}

export function combineClinicDateTime(
  dateIso: string,
  timeHHmm: string,
  zone = "Asia/Karachi"
): DateTime {
  const [hStr, mStr] = timeHHmm.split(":");
  return DateTime.fromISO(dateIso, { zone }).set({
    hour: Number(hStr),
    minute: Number(mStr),
    second: 0,
    millisecond: 0,
  });
}
