import { NextResponse } from "next/server";
import { DateTime } from "luxon";
import { requireRole } from "@/auth/session";
import { clinicNow, getConfig } from "@/config/env";
import { getSql } from "@/db/client";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireRole(["DOCTOR"]);
  if ("error" in auth) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.error === "UNAUTHORIZED" ? 401 : 403 }
    );
  }

  const sql = getSql();
  const cfg = getConfig();
  const tz = cfg.CLINIC_TIMEZONE;
  const refNow = clinicNow();

  const docs = await sql<{ id: string; name: string; speciality: string }[]>`
    select id, name, speciality from doctors where user_id = ${auth.user.userId} limit 1
  `;
  const doc = docs[0];
  if (!doc) {
    return NextResponse.json({
      clinicDateLabel: `Clinic date: ${refNow.toFormat("ccc d LLL yyyy")}`,
      doctor: null,
      appointments: [],
    });
  }

  const appts = await sql<{
    id: string;
    patient_name: string;
    start_at: Date;
    status: string;
    reason: string | null;
  }[]>`
    select
      a.id,
      u.display_name as patient_name,
      a.start_at,
      a.status,
      a.reason
    from appointments a
    join users u on u.id = a.patient_id
    where a.doctor_id = ${doc.id}
      and a.status = 'BOOKED'
    order by a.start_at asc
  `;

  return NextResponse.json({
    clinicDateLabel: `Clinic date: ${refNow.toFormat("ccc d LLL yyyy")}`,
    doctor: doc,
    appointments: appts.map((a) => {
      const local = DateTime.fromJSDate(new Date(a.start_at), { zone: "utc" }).setZone(tz);
      const end = local.plus({ minutes: 30 });
      return {
        id: a.id,
        patientName: a.patient_name,
        dateLabel: local.toFormat("ccc d LLL yyyy"),
        timeRangeLabel: `${local.toFormat("HH:mm")}–${end.toFormat("HH:mm")}`,
        status: a.status,
        reason: a.reason,
      };
    }),
  });
}
