import { redirect } from "next/navigation";
import { DateTime } from "luxon";
import { getCurrentSession } from "@/auth/session";
import { clinicNow, getConfig } from "@/config/env";
import { getSql } from "@/db/client";
import { ClinicHeader } from "@/components/ClinicHeader";

export const dynamic = "force-dynamic";

export default async function DoctorPage() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role === "PATIENT") redirect("/patient");
  if (user.role === "RECEPTION") redirect("/reception");

  const sql = getSql();
  const cfg = getConfig();
  const tz = cfg.CLINIC_TIMEZONE;
  const refNow = clinicNow();
  const clinicDateLabel = `Clinic date: ${refNow.toFormat("ccc d LLL yyyy")}`;

  const docs = await sql<{ id: string; name: string; speciality: string }[]>`
    select id, name, speciality from doctors where user_id = ${user.userId} limit 1
  `;
  const doc = docs[0];

  const appts = doc
    ? await sql<{
        id: string;
        patient_name: string;
        start_at: Date;
        reason: string | null;
      }[]>`
        select a.id, u.display_name as patient_name, a.start_at, a.reason
        from appointments a
        join users u on u.id = a.patient_id
        where a.doctor_id = ${doc.id} and a.status = 'BOOKED'
        order by a.start_at asc
      `
    : [];

  return (
    <div className="min-h-screen flex flex-col bg-light-surface">
      <ClinicHeader
        clinicDateLabel={clinicDateLabel}
        user={{
          displayName: user.displayName,
          email: user.email,
          role: user.role,
        }}
        subtitle="Doctor Schedule"
      />
      <main className="flex-1 max-w-[960px] w-full mx-auto px-6 py-6 flex flex-col gap-4">
        <h1 className="font-headline text-2xl font-medium text-light-on-surface">
          {doc ? `${doc.name} — Booked Appointments` : "My Schedule"}
        </h1>
        {appts.length === 0 ? (
          <div className="rounded-xl bg-light-surface-bright border border-light-outline-variant p-6 text-sm text-light-on-surface-variant">
            No upcoming booked appointments.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {appts.map((a) => {
              const local = DateTime.fromJSDate(new Date(a.start_at), {
                zone: "utc",
              }).setZone(tz);
              const end = local.plus({ minutes: 30 });
              return (
                <div
                  key={a.id}
                  className="rounded-xl bg-light-surface-bright border border-light-outline-variant p-4 flex items-center justify-between gap-4"
                >
                  <div>
                    <p className="text-sm font-bold text-light-on-surface">
                      {a.patient_name}
                    </p>
                    {a.reason ? (
                      <p className="text-xs text-light-on-surface-variant">
                        Note: {a.reason}
                      </p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-light-on-surface">
                      {local.toFormat("ccc d LLL yyyy")}
                    </p>
                    <p className="font-mono text-xs text-light-on-surface-variant tabular-nums">
                      {local.toFormat("HH:mm")}–{end.toFormat("HH:mm")}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
