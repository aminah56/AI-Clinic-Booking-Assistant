import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { getSql } from "@/db/client";
import { confirmPendingAction, proposeBooking } from "@/domain/rules";

const hasLiveDb = Boolean(process.env.TEST_DATABASE_URL);

describe.skipIf(!hasLiveDb)("PostgreSQL booking & double-booking integration", () => {
  it("prevents double-booking via partial unique index and transaction check", async () => {
    const sql = getSql();
    const docs = await sql<{ id: string }[]>`
      select id from doctors where speciality_key = 'gp' limit 1
    `;
    const users = await sql<{ id: string; email: string }[]>`
      select id, email from users where email in ('bilal@shifacare.example', 'hira@shifacare.example')
    `;
    const docId = docs[0]!.id;
    const hiraId = users.find((u) => u.email === "hira@shifacare.example")!.id;
    const takenSlot = DateTime.fromISO("2026-12-17T11:00:00", {
      zone: "Asia/Karachi",
    })
      .toUTC()
      .toISO()!;

    const prop = await proposeBooking({
      patientId: hiraId,
      doctorId: docId,
      startAtUtc: takenSlot,
      db: sql,
    });
    expect(prop.ok).toBe(false);
    if (!prop.ok) {
      expect(prop.code).toBe("TAKEN");
    }

    const freeSlot = DateTime.fromISO("2026-12-18T10:00:00", {
      zone: "Asia/Karachi",
    })
      .toUTC()
      .toISO()!;
    const propFree = await proposeBooking({
      patientId: hiraId,
      doctorId: docId,
      startAtUtc: freeSlot,
      db: sql,
    });
    expect(propFree.ok).toBe(true);
    if (propFree.ok) {
      const conf = await confirmPendingAction({
        patientId: hiraId,
        pendingActionId: propFree.pendingAction.id,
        db: sql,
      });
      expect(conf.ok).toBe(true);
    }
  });
});
