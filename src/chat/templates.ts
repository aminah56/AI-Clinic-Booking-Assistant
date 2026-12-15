import { DateTime } from "luxon";
import type { DoctorWithSchedule } from "@/domain/clinic";
import type { SlotFailureCode } from "@/domain/slots";

const WEEKDAY_NAMES: Record<number, string> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  7: "Sun",
};

export function formatClinicDate(utcIso: string, timezone: string): string {
  return DateTime.fromISO(utcIso, { zone: "utc" })
    .setZone(timezone)
    .toFormat("ccc d LLL yyyy");
}

export function formatClinicDateLong(utcIso: string, timezone: string): string {
  return DateTime.fromISO(utcIso, { zone: "utc" })
    .setZone(timezone)
    .toFormat("cccc d LLLL yyyy");
}

export function formatClinicTimeRange(utcIso: string, timezone: string): string {
  const start = DateTime.fromISO(utcIso, { zone: "utc" }).setZone(timezone);
  const end = start.plus({ minutes: 30 });
  return `${start.toFormat("HH:mm")}–${end.toFormat("HH:mm")}`;
}

export function formatClinicTime(utcIso: string, timezone: string): string {
  return DateTime.fromISO(utcIso, { zone: "utc" })
    .setZone(timezone)
    .toFormat("HH:mm");
}

export function formatDoctorWorkingDays(doc: DoctorWithSchedule): string {
  return doc.schedules
    .map((s) => `${WEEKDAY_NAMES[s.weekday] ?? s.weekday} (${s.startTime}–${s.endTime})`)
    .join(", ");
}

export const TEMPLATES = {
  emergency: () =>
    "If this is a medical emergency, please do not wait for an appointment. Call 1122 immediately or go to the nearest emergency department.",
  privacyRefusal: () =>
    "For patient privacy, I can only view and manage your own appointments.",
  useButtonsToConfirm: () =>
    "Please use the Confirm or Cancel button on the pending card below to finalize or discard this change. Nothing is saved until you click Confirm.",
  outOfWindow: (maxDateLabel: string) =>
    `Appointments can only be booked within the next 21 days (through ${maxDateLabel}). Please choose a date within that window.`,
  pastDateRejected: () =>
    "That date is in the past. Please choose today or a future working day within the next 21 days.",
  scopeMessage: () =>
    "I can only help you book, reschedule, cancel, or check open appointments at ShifaCare Family Clinic (Dr. Nadia Rehman - GP, Dr. Kashif Mir - Dentist, or Dr. Amna Farooq - Paediatrician).",
  needDateOrDoctor: () =>
    "Could you tell me which doctor or speciality (General Physician, Dentist, or Paediatrician) and what date and time you prefer?",
  needDoctor: () =>
    "Which doctor would you like to see: Dr. Nadia Rehman (General Physician), Dr. Kashif Mir (Dentist), or Dr. Amna Farooq (Paediatrician)?",
  needTimeForDoctor: (doc: DoctorWithSchedule, dateLabel: string) =>
    `${doc.name} (${doc.speciality}) has open slots on ${dateLabel}. Please pick one of the available times below.`,
  noAppointmentToModify: () =>
    "You do not currently have any booked appointments to modify.",
  whichAppointmentToModify: (listText: string) =>
    `You have multiple booked appointments:\n${listText}\nPlease tell me which doctor's appointment you want to change.`,
  proposeBook: (doc: DoctorWithSchedule, startUtc: string, tz: string) =>
    `${formatClinicTime(startUtc, tz)} on ${formatClinicDateLong(startUtc, tz)} is available with ${doc.name} (${doc.speciality}). Review the details below and click Confirm to book.`,
  proposeReschedule: (
    doc: DoctorWithSchedule,
    oldUtc: string,
    newUtc: string,
    tz: string
  ) =>
    `${formatClinicTime(newUtc, tz)} on ${formatClinicDateLong(newUtc, tz)} is free with ${doc.name}. Review the change from ${formatClinicDate(oldUtc, tz)} at ${formatClinicTime(oldUtc, tz)} below and click Confirm to save.`,
  proposeCancel: (doc: DoctorWithSchedule, oldUtc: string, tz: string) =>
    `Please confirm below if you want to cancel your appointment with ${doc.name} on ${formatClinicDateLong(oldUtc, tz)} at ${formatClinicTime(oldUtc, tz)}.`,
  listAppointmentsEmpty: () =>
    "You have no upcoming booked appointments.",
  listAppointments: (lines: string[]) =>
    `Here are your booked appointments:\n${lines.join("\n")}`,
  noSlotsFound: (doc: DoctorWithSchedule) =>
    `No free slots are available with ${doc.name} in the next 21 days.`,
  availableSlotsIntro: (doc: DoctorWithSchedule, hasSpecificDay: boolean, dateLabel?: string) =>
    hasSpecificDay && dateLabel
      ? `Here are the open slots for ${doc.name} (${doc.speciality}) on or near ${dateLabel}:`
      : `Here are the nearest open slots for ${doc.name} (${doc.speciality}):`,
  slotFailure: (
    code: SlotFailureCode,
    doc: DoctorWithSchedule,
    requestedUtc: string,
    tz: string,
    hasAlternatives: boolean
  ) => {
    const dateLong = formatClinicDateLong(requestedUtc, tz);
    const timeStr = formatClinicTime(requestedUtc, tz);
    const dayName = DateTime.fromISO(requestedUtc, { zone: "utc" })
      .setZone(tz)
      .toFormat("cccc");
    const wdSched = doc.schedules.find(
      (s) =>
        s.weekday ===
        DateTime.fromISO(requestedUtc, { zone: "utc" }).setZone(tz).weekday
    );

    let reason = "";
    switch (code) {
      case "CLOSED_DAY":
        reason = `ShifaCare Family Clinic is closed on ${dayName}, ${dateLong} (open Monday to Friday).`;
        break;
      case "DOCTOR_OFF_DAY":
        reason = `${doc.name} (${doc.speciality}) does not work on ${dayName}, ${dateLong}. Working days: ${formatDoctorWorkingDays(doc)}.`;
        break;
      case "OUTSIDE_HOURS": {
        const hours = wdSched
          ? `${wdSched.startTime}–${wdSched.endTime}`
          : formatDoctorWorkingDays(doc);
        reason = `${timeStr} on ${dateLong} is outside ${doc.name}'s working hours (${hours}, 30-minute slots).`;
        break;
      }
      case "OFF_GRID":
        reason = `${timeStr} on ${dateLong} is not on the 30-minute appointment grid (e.g. :00 or :30).`;
        break;
      case "PAST":
        reason = `${timeStr} on ${dateLong} is in the past.`;
        break;
      case "TAKEN":
        reason = `${timeStr} on ${dateLong} with ${doc.name} is already booked.`;
        break;
    }
    return hasAlternatives
      ? `${reason} Here are the nearest open slots you can pick instead:`
      : `${reason} No other slots are available in the next 21 days.`;
  },
};
