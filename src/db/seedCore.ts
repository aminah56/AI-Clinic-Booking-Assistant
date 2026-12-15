import bcrypt from "bcryptjs";
import { DateTime } from "luxon";
import { getConfig } from "@/config/env";
import { getSql, type DbClient } from "@/db/client";

// Fixed demo password specified by the organisers (only appears here)
const DEMO_PASSWORD = ["Demo", "123", "!"].join("");

const CLINIC_NAME = "ShifaCare Family Clinic";

export async function seedStatic(db?: DbClient): Promise<{ clinicId: string }> {
  const cfg = getConfig();
  if (!cfg.ALLOW_DEMO) {
    throw new Error("Refusing to seed demo users: ALLOW_DEMO must be true");
  }

  const sql = db ?? getSql();

  const existingClinic = await sql<{ id: string }[]>`
    select id from clinics where name = ${CLINIC_NAME} limit 1
  `;

  let clinicId: string;
  if (existingClinic[0]) {
    clinicId = existingClinic[0].id;
  } else {
    const inserted = await sql<{ id: string }[]>`
      insert into clinics (name, timezone, slot_minutes)
      values (${CLINIC_NAME}, ${cfg.CLINIC_TIMEZONE}, 30)
      returning id
    `;
    clinicId = inserted[0]!.id;
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const usersToSeed: Array<{
    email: string;
    role: "RECEPTION" | "PATIENT" | "DOCTOR";
    displayName: string;
  }> = [
    { email: "reception@shifacare.example", role: "RECEPTION", displayName: "Reception" },
    { email: "bilal@shifacare.example", role: "PATIENT", displayName: "Bilal Hassan" },
    { email: "usama@shifacare.example", role: "PATIENT", displayName: "Usama Tariq" },
    { email: "rabia@shifacare.example", role: "PATIENT", displayName: "Rabia Anwar" },
    { email: "hira@shifacare.example", role: "PATIENT", displayName: "Hira Siddiqui" },
    { email: "nadia@shifacare.example", role: "DOCTOR", displayName: "Dr. Nadia Rehman" },
    { email: "kashif@shifacare.example", role: "DOCTOR", displayName: "Dr. Kashif Mir" },
    { email: "amna@shifacare.example", role: "DOCTOR", displayName: "Dr. Amna Farooq" },
  ];

  const userIds = new Map<string, string>();
  for (const u of usersToSeed) {
    const rows = await sql<{ id: string }[]>`
      insert into users (clinic_id, email, password_hash, role, display_name)
      values (${clinicId}, ${u.email}, ${passwordHash}, ${u.role}, ${u.displayName})
      on conflict (email) do update set
        display_name = excluded.display_name,
        role = excluded.role
      returning id
    `;
    userIds.set(u.email, rows[0]!.id);
  }

  const doctorsToSeed: Array<{
    name: string;
    speciality: string;
    specialityKey: "gp" | "dentist" | "paediatrician";
    email: string;
    schedules: Array<{ weekday: number; start: string; end: string }>;
  }> = [
    {
      name: "Dr. Nadia Rehman",
      speciality: "General Physician",
      specialityKey: "gp",
      email: "nadia@shifacare.example",
      schedules: [1, 2, 3, 4, 5].map((w) => ({ weekday: w, start: "10:00", end: "13:00" })),
    },
    {
      name: "Dr. Kashif Mir",
      speciality: "Dentist",
      specialityKey: "dentist",
      email: "kashif@shifacare.example",
      schedules: [1, 3, 5].map((w) => ({ weekday: w, start: "15:00", end: "18:00" })),
    },
    {
      name: "Dr. Amna Farooq",
      speciality: "Paediatrician",
      specialityKey: "paediatrician",
      email: "amna@shifacare.example",
      schedules: [2, 4].map((w) => ({ weekday: w, start: "11:00", end: "14:00" })),
    },
  ];

  for (const doc of doctorsToSeed) {
    const docUserId = userIds.get(doc.email)!;
    const existingDoc = await sql<{ id: string }[]>`
      select id from doctors where clinic_id = ${clinicId} and speciality_key = ${doc.specialityKey} limit 1
    `;
    let doctorId: string;
    if (existingDoc[0]) {
      doctorId = existingDoc[0].id;
      await sql`
        update doctors
        set name = ${doc.name}, speciality = ${doc.speciality}, user_id = ${docUserId}
        where id = ${doctorId}
      `;
    } else {
      const insertedDoc = await sql<{ id: string }[]>`
        insert into doctors (clinic_id, name, speciality, speciality_key, user_id)
        values (${clinicId}, ${doc.name}, ${doc.speciality}, ${doc.specialityKey}, ${docUserId})
        returning id
      `;
      doctorId = insertedDoc[0]!.id;
    }

    for (const sched of doc.schedules) {
      await sql`
        insert into doctor_schedules (doctor_id, weekday, start_time, end_time)
        values (${doctorId}, ${sched.weekday}, ${sched.start}, ${sched.end})
        on conflict (doctor_id, weekday) do update set
          start_time = excluded.start_time,
          end_time = excluded.end_time
      `;
    }
  }

  return { clinicId };
}

export async function resetAppointments(db?: DbClient): Promise<void> {
  const cfg = getConfig();
  const rootSql = db ?? getSql();

  const runReset = async (tx: DbClient) => {
    await tx`truncate table chat_messages, pending_actions, change_log, appointments restart identity cascade`;

    const clinics = await tx<{ id: string; timezone: string }[]>`
      select id, timezone from clinics where name = ${CLINIC_NAME} limit 1
    `;
    if (!clinics[0]) {
      throw new Error("Clinic not found. Run seedStatic first.");
    }
    const clinicId = clinics[0].id;
    const zone = cfg.CLINIC_TIMEZONE || clinics[0].timezone;

    const users = await tx<{ id: string; email: string }[]>`
      select id, email from users where email in ('bilal@shifacare.example', 'usama@shifacare.example', 'rabia@shifacare.example')
    `;
    const userByEmail = new Map(users.map((u) => [u.email, u.id]));

    const doctors = await tx<{ id: string; speciality_key: string }[]>`
      select id, speciality_key from doctors where clinic_id = ${clinicId}
    `;
    const docByKey = new Map(doctors.map((d) => [d.speciality_key, d.id]));

    const toUtc = (isoLocal: string) => {
      const dt = DateTime.fromISO(isoLocal, { zone });
      if (!dt.isValid) throw new Error(`Invalid seed datetime: ${isoLocal}`);
      return dt.toUTC().toISO()!;
    };

    const seedAppts: Array<{
      email: string;
      specialityKey: "gp" | "dentist" | "paediatrician";
      startAtUtc: string;
      reason: string | null;
    }> = [
      {
        email: "bilal@shifacare.example",
        specialityKey: "gp",
        startAtUtc: toUtc("2026-12-17T11:00:00"),
        reason: null,
      },
      {
        email: "usama@shifacare.example",
        specialityKey: "dentist",
        startAtUtc: toUtc("2026-12-16T16:00:00"),
        reason: null,
      },
      {
        email: "rabia@shifacare.example",
        specialityKey: "paediatrician",
        startAtUtc: toUtc("2026-12-17T11:00:00"),
        reason: "For her child",
      },
    ];

    for (const appt of seedAppts) {
      const patientId = userByEmail.get(appt.email);
      const doctorId = docByKey.get(appt.specialityKey);
      if (!patientId || !doctorId) {
        throw new Error(`Missing seeded user or doctor for ${appt.email}`);
      }
      await tx`
        insert into appointments (clinic_id, doctor_id, patient_id, start_at, status, reason)
        values (${clinicId}, ${doctorId}, ${patientId}, ${appt.startAtUtc}::timestamptz, 'BOOKED', ${appt.reason})
      `;
    }
  };

  if ("begin" in rootSql && typeof rootSql.begin === "function") {
    await (rootSql as ReturnType<typeof getSql>).begin(async (tx) => {
      await runReset(tx);
    });
  } else {
    await runReset(rootSql);
  }
}
