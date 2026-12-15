import type { DbClient } from "@/db/client";

export type SpecialityKey = "gp" | "dentist" | "paediatrician";

export interface ScheduleWindow {
  weekday: number; // 1 = Monday ... 7 = Sunday
  startTime: string; // HH:mm
  endTime: string; // HH:mm
}

export interface DoctorWithSchedule {
  id: string;
  clinicId: string;
  name: string;
  speciality: string;
  specialityKey: SpecialityKey;
  userId: string | null;
  schedules: ScheduleWindow[];
}

export interface ClinicInfo {
  id: string;
  name: string;
  timezone: string;
  slotMinutes: number;
}

function normalizeTime(t: string): string {
  // Postgres time returns "HH:MM:SS"
  return t.slice(0, 5);
}

export async function loadClinicInfo(db: DbClient): Promise<ClinicInfo | null> {
  const rows = await db<{
    id: string;
    name: string;
    timezone: string;
    slot_minutes: number;
  }[]>`
    select id, name, timezone, slot_minutes from clinics limit 1
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    timezone: row.timezone,
    slotMinutes: row.slot_minutes,
  };
}

export async function loadClinicDoctors(
  db: DbClient
): Promise<DoctorWithSchedule[]> {
  const doctorRows = await db<{
    id: string;
    clinic_id: string;
    name: string;
    speciality: string;
    speciality_key: SpecialityKey;
    user_id: string | null;
  }[]>`
    select id, clinic_id, name, speciality, speciality_key, user_id
    from doctors
    order by name asc
  `;

  if (doctorRows.length === 0) return [];

  const scheduleRows = await db<{
    doctor_id: string;
    weekday: number;
    start_time: string;
    end_time: string;
  }[]>`
    select doctor_id, weekday, start_time::text as start_time, end_time::text as end_time
    from doctor_schedules
    order by weekday asc
  `;

  const byDoctor = new Map<string, ScheduleWindow[]>();
  for (const s of scheduleRows) {
    const list = byDoctor.get(s.doctor_id) ?? [];
    list.push({
      weekday: Number(s.weekday),
      startTime: normalizeTime(s.start_time),
      endTime: normalizeTime(s.end_time),
    });
    byDoctor.set(s.doctor_id, list);
  }

  return doctorRows.map((d) => ({
    id: d.id,
    clinicId: d.clinic_id,
    name: d.name,
    speciality: d.speciality,
    specialityKey: d.speciality_key,
    userId: d.user_id,
    schedules: byDoctor.get(d.id) ?? [],
  }));
}

export async function getDoctorById(
  doctorId: string,
  db: DbClient
): Promise<DoctorWithSchedule | null> {
  const all = await loadClinicDoctors(db);
  return all.find((d) => d.id === doctorId) ?? null;
}

export function resolveDoctorMatch(
  doctors: DoctorWithSchedule[],
  hint: { doctorId?: string | null; specialityKey?: string | null; doctorName?: string | null }
): DoctorWithSchedule | null {
  if (hint.doctorId) {
    const byId = doctors.find((d) => d.id === hint.doctorId);
    if (byId) return byId;
  }
  if (hint.specialityKey) {
    const key = hint.specialityKey.toLowerCase().trim();
    const byKey = doctors.find((d) => d.specialityKey === key);
    if (byKey) return byKey;
  }
  if (hint.doctorName) {
    const q = hint.doctorName.toLowerCase().trim();
    const byName = doctors.find(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        q.includes(d.name.toLowerCase().replace("dr. ", "")) ||
        d.speciality.toLowerCase().includes(q)
    );
    if (byName) return byName;
  }
  return null;
}
