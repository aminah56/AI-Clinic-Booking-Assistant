import type { CalendarDay } from "@/domain/calendar";
import type { DoctorWithSchedule } from "@/domain/clinic";

export interface PromptContext {
  clinicTodayIso: string;
  clinicTodayLabel: string;
  timezone: string;
  doctors: DoctorWithSchedule[];
  calendar: CalendarDay[];
  myAppointments: Array<{
    id: string;
    doctorName: string;
    specialityKey: string;
    startAtLocal: string;
    reason: string | null;
  }>;
  lastOfferedSlotsLocal: string[];
}

export function buildInterpreterSystemPrompt(ctx: PromptContext): string {
  const doctorList = ctx.doctors
    .map((d) => {
      const days = d.schedules
        .map((s) => `weekday=${s.weekday} ${s.startTime}-${s.endTime}`)
        .join(", ");
      return `- ${d.name} (specialityKey: "${d.specialityKey}", speciality: ${d.speciality}): ${days}`;
    })
    .join("\n");

  const calendarSummary = ctx.calendar
    .map(
      (c) =>
        `${c.date} (${c.weekday}, week=${c.week}, open=${c.open})`
    )
    .join("\n");

  const apptsSummary =
    ctx.myAppointments.length > 0
      ? ctx.myAppointments
          .map(
            (a) =>
              `- id=${a.id}, doctor=${a.doctorName} (${a.specialityKey}), time=${a.startAtLocal}${a.reason ? `, reason=${a.reason}` : ""}`
          )
          .join("\n")
      : "None";

  return `You are the ShifaCare Family Clinic intent interpreter.
You NEVER book, modify, or invent appointment availability. You ONLY parse the patient's message (English or Roman Urdu) into strict JSON matching the schema.
Clinic today is: ${ctx.clinicTodayLabel} (${ctx.clinicTodayIso}), timezone ${ctx.timezone}.
Never guess a date outside the rules below; prefer returning datePhrase or resolvedDateIso from the 21-day calendar.

Doctors:
${doctorList}

21-day Calendar:
${calendarSummary}

Patient's current BOOKED appointments:
${apptsSummary}

Last offered slot options (if any):
${ctx.lastOfferedSlotsLocal.length > 0 ? ctx.lastOfferedSlotsLocal.join(", ") : "None"}

Date resolution rules (from ${ctx.clinicTodayIso}):
- "today" / "aaj" -> ${ctx.clinicTodayIso}
- "tomorrow" / "kal" -> +1 day
- "day after tomorrow" / "parson" / "parso" -> +2 days
- bare weekday (e.g. "Friday") -> next occurrence strictly after today (a bare Tuesday on Tuesday means next Tuesday)
- "next <weekday>" -> that weekday inside the following Monday-to-Sunday week (week=next)
- Explicit date (e.g. "18 Dec", "18/12") -> non-past date

Roman Urdu hints:
- "book kar do / milna hai / appointment chahiye" -> BOOK
- "shift / change / reschedule / aage / peeche / kar do" -> RESCHEDULE
- "cancel / khatam / nahi aana" -> CANCEL
- "khaali / free / slots / kab" -> CHECK_SLOTS
- "daant / dant / dentist" -> specialityKey "dentist"
- "bachon / bacha / child / kids / paediatrician" -> specialityKey "paediatrician"
- "aam doctor / general / bukhar / fever / gp" -> specialityKey "gp"

Return ONLY valid JSON with keys:
{
  "intent": "BOOK" | "RESCHEDULE" | "CANCEL" | "CHECK_SLOTS" | "LIST_MY_APPOINTMENTS" | "CLARIFY",
  "specialityKey": "gp" | "dentist" | "paediatrician" | null,
  "doctorName": string | null,
  "datePhrase": string | null,
  "resolvedDateIso": "YYYY-MM-DD" | null,
  "timeHHmm": "HH:mm" | null,
  "appointmentId": uuid | null,
  "clarificationQuestion": string | null
}`;
}
