import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { nearestSlots, validateSlot } from "@/domain/slots";
import type { DoctorWithSchedule } from "@/domain/clinic";

const ZONE = "Asia/Karachi";
const REF_NOW = DateTime.fromISO("2026-12-15T09:00:00", { zone: ZONE });

const DR_NADIA: DoctorWithSchedule = {
  id: "doc-nadia",
  clinicId: "c1",
  name: "Dr. Nadia Rehman",
  speciality: "General Physician",
  specialityKey: "gp",
  userId: null,
  schedules: [1, 2, 3, 4, 5].map((w) => ({
    weekday: w,
    startTime: "10:00",
    endTime: "13:00",
  })),
};

const DR_KASHIF: DoctorWithSchedule = {
  id: "doc-kashif",
  clinicId: "c1",
  name: "Dr. Kashif Mir",
  speciality: "Dentist",
  specialityKey: "dentist",
  userId: null,
  schedules: [1, 3, 5].map((w) => ({
    weekday: w,
    startTime: "15:00",
    endTime: "18:00",
  })),
};

const DR_AMNA: DoctorWithSchedule = {
  id: "doc-amna",
  clinicId: "c1",
  name: "Dr. Amna Farooq",
  speciality: "Paediatrician",
  specialityKey: "paediatrician",
  userId: null,
  schedules: [2, 4].map((w) => ({
    weekday: w,
    startTime: "11:00",
    endTime: "14:00",
  })),
};

function toUtc(localIso: string): string {
  return DateTime.fromISO(localIso, { zone: ZONE }).toUTC().toISO()!;
}

describe("validateSlot priority order (Section 4.3)", () => {
  it("1. rejects CLOSED_DAY on Saturday and Sunday", () => {
    const res = validateSlot(DR_NADIA, toUtc("2026-12-19T11:00:00"), {
      refNow: REF_NOW,
      bookedStartsUtc: new Set(),
      timezone: ZONE,
    });
    expect(res.valid).toBe(false);
    if (!res.valid) expect(res.code).toBe("CLOSED_DAY");
  });

  it("2. rejects DOCTOR_OFF_DAY when doctor does not work that weekday", () => {
    const res = validateSlot(DR_KASHIF, toUtc("2026-12-15T16:00:00"), {
      refNow: REF_NOW,
      bookedStartsUtc: new Set(),
      timezone: ZONE,
    });
    expect(res.valid).toBe(false);
    if (!res.valid) expect(res.code).toBe("DOCTOR_OFF_DAY");
  });

  it("3. rejects OUTSIDE_HOURS including closing boundary (13:00 for Nadia, 18:00 for Kashif)", () => {
    const res = validateSlot(DR_NADIA, toUtc("2026-12-16T13:00:00"), {
      refNow: REF_NOW,
      bookedStartsUtc: new Set(),
      timezone: ZONE,
    });
    expect(res.valid).toBe(false);
    if (!res.valid) expect(res.code).toBe("OUTSIDE_HOURS");

    const lastValid = validateSlot(DR_NADIA, toUtc("2026-12-16T12:30:00"), {
      refNow: REF_NOW,
      bookedStartsUtc: new Set(),
      timezone: ZONE,
    });
    expect(lastValid.valid).toBe(true);
  });

  it("4. rejects OFF_GRID when not on 30-minute boundary", () => {
    const res = validateSlot(DR_NADIA, toUtc("2026-12-16T11:15:00"), {
      refNow: REF_NOW,
      bookedStartsUtc: new Set(),
      timezone: ZONE,
    });
    expect(res.valid).toBe(false);
    if (!res.valid) expect(res.code).toBe("OFF_GRID");
  });

  it("5. rejects PAST slots relative to clinicNow()", () => {
    const noonNow = DateTime.fromISO("2026-12-15T12:00:00", { zone: ZONE });
    const res = validateSlot(DR_NADIA, toUtc("2026-12-15T11:00:00"), {
      refNow: noonNow,
      bookedStartsUtc: new Set(),
      timezone: ZONE,
    });
    expect(res.valid).toBe(false);
    if (!res.valid) expect(res.code).toBe("PAST");
  });

  it("6. rejects TAKEN slots", () => {
    const slot = toUtc("2026-12-17T11:00:00");
    const res = validateSlot(DR_NADIA, slot, {
      refNow: REF_NOW,
      bookedStartsUtc: new Set([slot]),
      timezone: ZONE,
    });
    expect(res.valid).toBe(false);
    if (!res.valid) expect(res.code).toBe("TAKEN");
  });
});

describe("nearestSlots algorithm (Section 4.4)", () => {
  it("offers Wed and Fri slots when asking for Dentist on Tuesday", () => {
    const slots = nearestSlots({
      doctor: DR_KASHIF,
      requestedDateIso: "2026-12-15",
      requestedTimeHHmm: "16:00",
      bookedStartsUtc: new Set([toUtc("2026-12-16T16:00:00")]),
      refNow: REF_NOW,
      timezone: ZONE,
    });
    expect(slots.length).toBeGreaterThanOrEqual(3);
    expect(slots.length).toBeLessThanOrEqual(5);
    expect(slots).not.toContain(toUtc("2026-12-16T16:00:00"));
    const firstLocal = DateTime.fromISO(slots[0]!, { zone: "utc" }).setZone(ZONE);
    expect(firstLocal.toISODate()).toBe("2026-12-16");
  });

  it("skips excludeStart when rescheduling Dr. Amna from Thu 17 Dec 11:00 on Friday", () => {
    const rabiaSlot = toUtc("2026-12-17T11:00:00");
    const slots = nearestSlots({
      doctor: DR_AMNA,
      requestedDateIso: "2026-12-18",
      requestedTimeHHmm: "11:00",
      excludeStartUtc: rabiaSlot,
      bookedStartsUtc: new Set([rabiaSlot]),
      refNow: REF_NOW,
      timezone: ZONE,
    });
    expect(slots).not.toContain(rabiaSlot);
    expect(slots.length).toBeGreaterThanOrEqual(3);
    const dates = slots.map((s) =>
      DateTime.fromISO(s, { zone: "utc" }).setZone(ZONE).toISODate()
    );
    expect(dates).toContain("2026-12-17");
    expect(dates).toContain("2026-12-22");
  });
});
