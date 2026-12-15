import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import {
  combineClinicDateTime,
  resolveDatePhrase,
  resolveTimePhrase,
} from "@/domain/dates";
import { buildCalendar } from "@/domain/calendar";
import type { DoctorWithSchedule } from "@/domain/clinic";

const REF_NOW = DateTime.fromISO("2026-12-15T09:00:00", {
  zone: "Asia/Karachi",
});

const SAMPLE_DOCTORS: DoctorWithSchedule[] = [
  {
    id: "doc-nadia",
    clinicId: "clinic-1",
    name: "Dr. Nadia Rehman",
    speciality: "General Physician",
    specialityKey: "gp",
    userId: null,
    schedules: [1, 2, 3, 4, 5].map((w) => ({
      weekday: w,
      startTime: "10:00",
      endTime: "13:00",
    })),
  },
  {
    id: "doc-kashif",
    clinicId: "clinic-1",
    name: "Dr. Kashif Mir",
    speciality: "Dentist",
    specialityKey: "dentist",
    userId: null,
    schedules: [1, 3, 5].map((w) => ({
      weekday: w,
      startTime: "15:00",
      endTime: "18:00",
    })),
  },
];

describe("Date resolution rules (Section 4.2)", () => {
  it("resolves today / aaj to Tue 15 Dec 2026", () => {
    expect(resolveDatePhrase("today", REF_NOW).dateIso).toBe("2026-12-15");
    expect(resolveDatePhrase("aaj", REF_NOW).dateIso).toBe("2026-12-15");
  });

  it("resolves tomorrow / kal to Wed 16 Dec 2026", () => {
    expect(resolveDatePhrase("tomorrow", REF_NOW).dateIso).toBe("2026-12-16");
    expect(resolveDatePhrase("kal", REF_NOW).dateIso).toBe("2026-12-16");
  });

  it("resolves day after tomorrow / parson to Thu 17 Dec 2026", () => {
    expect(resolveDatePhrase("day after tomorrow", REF_NOW).dateIso).toBe("2026-12-17");
    expect(resolveDatePhrase("parson busy hoon", REF_NOW).dateIso).toBe("2026-12-17");
  });

  it("resolves bare weekdays strictly after today", () => {
    expect(resolveDatePhrase("Friday", REF_NOW).dateIso).toBe("2026-12-18");
    expect(resolveDatePhrase("Tuesday", REF_NOW).dateIso).toBe("2026-12-22");
    expect(resolveDatePhrase("Saturday", REF_NOW).dateIso).toBe("2026-12-19");
  });

  it("resolves next <weekday> to the following Monday-to-Sunday week", () => {
    expect(resolveDatePhrase("next Monday", REF_NOW).dateIso).toBe("2026-12-21");
    expect(resolveDatePhrase("next Tuesday", REF_NOW).dateIso).toBe("2026-12-22");
    expect(resolveDatePhrase("next Friday", REF_NOW).dateIso).toBe("2026-12-25");
  });

  it("resolves explicit dates and rejects dates beyond 21 days", () => {
    expect(resolveDatePhrase("18 Dec", REF_NOW).dateIso).toBe("2026-12-18");
    expect(resolveDatePhrase("18/12", REF_NOW).dateIso).toBe("2026-12-18");

    const far = resolveDatePhrase("15 Jan 2027", REF_NOW);
    expect(far.outOfWindow).toBe(true);
  });

  it("parses English and Roman Urdu time phrases", () => {
    expect(resolveTimePhrase("at 4")).toBe("16:00");
    expect(resolveTimePhrase("4 pm")).toBe("16:00");
    expect(resolveTimePhrase("11:30")).toBe("11:30");
    expect(resolveTimePhrase("shaam 5 baje")).toBe("17:00");
    expect(resolveTimePhrase("subah 10")).toBe("10:00");
  });

  it("builds a 21-day calendar with correct week labels", () => {
    const cal = buildCalendar(SAMPLE_DOCTORS, REF_NOW);
    expect(cal).toHaveLength(21);
    expect(cal[0]?.date).toBe("2026-12-15");
    expect(cal[0]?.week).toBe("this");
    expect(cal[0]?.open).toBe(true);

    const sat = cal.find((d) => d.date === "2026-12-19");
    expect(sat?.open).toBe(false);
    expect(sat?.doctors).toEqual([]);

    const fri = cal.find((d) => d.date === "2026-12-18");
    expect(fri?.doctors).toEqual(["doc-nadia", "doc-kashif"]);

    const monNext = cal.find((d) => d.date === "2026-12-21");
    expect(monNext?.week).toBe("next");
  });

  it("combines clinic date and time into Asia/Karachi DateTime", () => {
    const dt = combineClinicDateTime("2026-12-18", "11:00", "Asia/Karachi");
    expect(dt.toUTC().toISO()).toBe("2026-12-18T06:00:00.000Z");
  });
});
