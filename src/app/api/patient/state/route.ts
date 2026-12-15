import { NextResponse } from "next/server";
import { DateTime } from "luxon";
import { requireRole } from "@/auth/session";
import { clinicNow, getConfig } from "@/config/env";
import { getSql } from "@/db/client";
import { loadClinicDoctors } from "@/domain/clinic";
import { getActivePendingAction } from "@/domain/rules";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireRole(["PATIENT"]);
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

  const [doctors, appts, messages, pending] = await Promise.all([
    loadClinicDoctors(sql),
    sql<{
      id: string;
      doctor_id: string;
      doctor_name: string;
      speciality: string;
      speciality_key: string;
      start_at: Date;
      status: string;
      reason: string | null;
    }[]>`
      select
        a.id,
        a.doctor_id,
        d.name as doctor_name,
        d.speciality,
        d.speciality_key,
        a.start_at,
        a.status,
        a.reason
      from appointments a
      join doctors d on d.id = a.doctor_id
      where a.patient_id = ${auth.user.userId}
        and a.status = 'BOOKED'
      order by a.start_at asc
    `,
    sql<{
      id: string;
      role: "user" | "assistant";
      text: string;
      meta: Record<string, unknown>;
      created_at: Date;
    }[]>`
      select id, role, text, meta, created_at
      from chat_messages
      where patient_id = ${auth.user.userId}
      order by created_at asc
      limit 100
    `,
    getActivePendingAction(auth.user.userId, sql),
  ]);

  const docById = new Map(doctors.map((d) => [d.id, d]));
  const enrichedPending = pending
    ? {
        ...pending,
        doctorName: docById.get(pending.doctorId ?? "")?.name ?? "Doctor",
        speciality: docById.get(pending.doctorId ?? "")?.speciality ?? "",
      }
    : null;

  return NextResponse.json({
    user: {
      id: auth.user.userId,
      email: auth.user.email,
      displayName: auth.user.displayName,
      role: auth.user.role,
    },
    clinicDateLabel: `Clinic date: ${refNow.toFormat("ccc d LLL yyyy")}`,
    timezone: tz,
    doctors,
    appointments: appts.map((a) => {
      const local = DateTime.fromJSDate(new Date(a.start_at), { zone: "utc" }).setZone(tz);
      const end = local.plus({ minutes: 30 });
      return {
        id: a.id,
        doctorId: a.doctor_id,
        doctorName: a.doctor_name,
        speciality: a.speciality,
        specialityKey: a.speciality_key,
        startAtUtc: local.toUTC().toISO()!,
        dateLabel: local.toFormat("ccc d LLL yyyy"),
        timeRangeLabel: `${local.toFormat("HH:mm")}–${end.toFormat("HH:mm")}`,
        status: a.status,
        reason: a.reason,
      };
    }),
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      meta: m.meta,
      createdAt: DateTime.fromJSDate(new Date(m.created_at), { zone: "utc" }).toISO()!,
    })),
    pendingAction: enrichedPending,
  });
}
