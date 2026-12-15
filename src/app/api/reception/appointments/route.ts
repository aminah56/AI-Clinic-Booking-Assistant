import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { DateTime } from "luxon";
import { requireRole } from "@/auth/session";
import { clinicNow, getConfig } from "@/config/env";
import { getSql } from "@/db/client";
import { loadClinicDoctors } from "@/domain/clinic";

export const runtime = "nodejs";

const querySchema = z.object({
  status: z.enum(["ALL", "BOOKED", "CANCELLED"]).default("ALL"),
  doctorId: z.string().uuid().optional().or(z.literal("")),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("")),
});

export async function GET(req: NextRequest) {
  const auth = await requireRole(["RECEPTION"]);
  if ("error" in auth) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.error === "UNAUTHORIZED" ? 401 : 403 }
    );
  }

  const parsed = querySchema.safeParse({
    status: req.nextUrl.searchParams.get("status") ?? "ALL",
    doctorId: req.nextUrl.searchParams.get("doctorId") ?? "",
    date: req.nextUrl.searchParams.get("date") ?? "",
  });

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid filter parameters" }, { status: 400 });
  }

  const sql = getSql();
  const cfg = getConfig();
  const tz = cfg.CLINIC_TIMEZONE;
  const refNow = clinicNow();

  const { status, doctorId, date } = parsed.data;
  const statusFilterParam = status === "ALL" ? null : status;
  const doctorFilterParam = doctorId && doctorId.length > 0 ? doctorId : null;

  let dayStartUtc: string | null = null;
  let dayEndUtc: string | null = null;
  if (date) {
    const start = DateTime.fromISO(date, { zone: tz }).startOf("day");
    dayStartUtc = start.toUTC().toISO()!;
    dayEndUtc = start.plus({ days: 1 }).toUTC().toISO()!;
  }

  const [doctors, appts, logs] = await Promise.all([
    loadClinicDoctors(sql),
    sql<{
      id: string;
      doctor_id: string;
      doctor_name: string;
      speciality: string;
      patient_id: string;
      patient_name: string;
      patient_email: string;
      start_at: Date;
      status: "BOOKED" | "CANCELLED";
      reason: string | null;
      updated_at: Date;
    }[]>`
      select
        a.id,
        a.doctor_id,
        d.name as doctor_name,
        d.speciality,
        a.patient_id,
        u.display_name as patient_name,
        u.email as patient_email,
        a.start_at,
        a.status,
        a.reason,
        a.updated_at
      from appointments a
      join doctors d on d.id = a.doctor_id
      join users u on u.id = a.patient_id
      where (${statusFilterParam}::appt_status is null or a.status = ${statusFilterParam}::appt_status)
        and (${doctorFilterParam}::uuid is null or a.doctor_id = ${doctorFilterParam}::uuid)
        and (${dayStartUtc}::timestamptz is null or (a.start_at >= ${dayStartUtc}::timestamptz and a.start_at < ${dayEndUtc}::timestamptz))
      order by a.start_at asc, a.created_at asc
    `,
    sql<{
      id: string;
      appointment_id: string;
      action: "BOOKED" | "RESCHEDULED" | "CANCELLED";
      old_start_at: Date | null;
      new_start_at: Date | null;
      actor_name: string;
      actor_role: string;
      created_at: Date;
    }[]>`
      select
        c.id,
        c.appointment_id,
        c.action,
        c.old_start_at,
        c.new_start_at,
        u.display_name as actor_name,
        c.actor_role,
        c.created_at
      from change_log c
      join users u on u.id = c.actor_id
      order by c.created_at asc
    `,
  ]);

  const logsByAppt = new Map<
    string,
    Array<{
      id: string;
      action: string;
      oldLabel: string | null;
      newLabel: string | null;
      actorName: string;
      actorRole: string;
      createdAtLabel: string;
    }>
  >();

  const formatDt = (d: Date | null) => {
    if (!d) return null;
    const local = DateTime.fromJSDate(new Date(d), { zone: "utc" }).setZone(tz);
    return local.toFormat("ccc d LLL yyyy, HH:mm");
  };

  for (const l of logs) {
    const arr = logsByAppt.get(l.appointment_id) ?? [];
    arr.push({
      id: l.id,
      action: l.action,
      oldLabel: formatDt(l.old_start_at),
      newLabel: formatDt(l.new_start_at),
      actorName: l.actor_name,
      actorRole: l.actor_role,
      createdAtLabel: DateTime.fromJSDate(new Date(l.created_at), { zone: "utc" })
        .setZone(tz)
        .toFormat("d LLL HH:mm:ss"),
    });
    logsByAppt.set(l.appointment_id, arr);
  }

  return NextResponse.json({
    clinicDateLabel: `Clinic date: ${refNow.toFormat("ccc d LLL yyyy")}`,
    allowDemo: cfg.ALLOW_DEMO,
    doctors,
    appointments: appts.map((a) => {
      const local = DateTime.fromJSDate(new Date(a.start_at), { zone: "utc" }).setZone(tz);
      const end = local.plus({ minutes: 30 });
      return {
        id: a.id,
        doctorId: a.doctor_id,
        doctorName: a.doctor_name,
        speciality: a.speciality,
        patientName: a.patient_name,
        patientEmail: a.patient_email,
        dateLabel: local.toFormat("ccc d LLL yyyy"),
        dateIso: local.toISODate()!,
        timeRangeLabel: `${local.toFormat("HH:mm")}–${end.toFormat("HH:mm")}`,
        status: a.status,
        reason: a.reason,
        history: logsByAppt.get(a.id) ?? [],
      };
    }),
  });
}
