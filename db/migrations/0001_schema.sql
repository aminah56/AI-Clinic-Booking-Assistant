create type user_role as enum ('PATIENT','RECEPTION','DOCTOR');
create type appt_status as enum ('BOOKED','CANCELLED');
create type pending_type as enum ('BOOK','RESCHEDULE','CANCEL');
create type pending_status as enum ('PENDING','CONFIRMED','CANCELLED','EXPIRED');

create table clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'Asia/Karachi',
  slot_minutes int not null default 30
);

create table users (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id),
  email text not null,
  password_hash text not null,
  role user_role not null,
  display_name text not null,
  created_at timestamptz not null default now(),
  constraint users_email_lowercase check (email = lower(email))
);
create unique index users_email_uq on users (email);

create table doctors (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id),
  name text not null,
  speciality text not null,
  speciality_key text not null check (speciality_key in ('gp','dentist','paediatrician')),
  user_id uuid references users(id)
);

create table doctor_schedules (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references doctors(id),
  weekday smallint not null check (weekday between 1 and 7),   -- ISO: 1 = Monday
  start_time time not null,
  end_time time not null,
  check (end_time > start_time),
  unique (doctor_id, weekday)
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id),
  doctor_id uuid not null references doctors(id),
  patient_id uuid not null references users(id),
  start_at timestamptz not null,
  status appt_status not null default 'BOOKED',
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint appt_on_30_min_grid check ((extract(epoch from start_at))::bigint % 1800 = 0)
);

-- THE double-booking guarantee:
create unique index appt_one_booked_per_slot on appointments (doctor_id, start_at) where status = 'BOOKED';
create index appt_patient_start on appointments (patient_id, start_at);
create index appt_doctor_start on appointments (doctor_id, start_at);

create table pending_actions (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references users(id),
  type pending_type not null,
  appointment_id uuid references appointments(id),
  doctor_id uuid references doctors(id),
  old_start_at timestamptz,            -- snapshot, used for the stale check at confirm
  new_start_at timestamptz,
  status pending_status not null default 'PENDING',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  resolved_at timestamptz,
  check (
    (type = 'BOOK'       and doctor_id is not null and new_start_at is not null and appointment_id is null) or
    (type = 'RESCHEDULE' and appointment_id is not null and doctor_id is not null and new_start_at is not null and old_start_at is not null) or
    (type = 'CANCEL'     and appointment_id is not null and old_start_at is not null)
  )
);
-- at most one open proposal per patient (a new proposal cancels the old one first)
create unique index pending_one_open_per_patient on pending_actions (patient_id) where status = 'PENDING';
create index pending_lookup on pending_actions (patient_id, status, expires_at);

create table chat_messages (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references users(id),
  role text not null check (role in ('user','assistant')),
  text text not null check (char_length(text) <= 2000),
  meta jsonb not null default '{}'::jsonb,   -- offered slots, card info
  created_at timestamptz not null default now()
);
create index chat_patient_time on chat_messages (patient_id, created_at);

create table change_log (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references appointments(id),
  action text not null check (action in ('BOOKED','RESCHEDULED','CANCELLED')),
  old_start_at timestamptz,
  new_start_at timestamptz,
  actor_id uuid not null references users(id),
  actor_role user_role not null,
  created_at timestamptz not null default now()
);
create index change_by_appt on change_log (appointment_id, created_at);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,        -- SHA-256 of the random cookie token, never the token
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_expiry on sessions (expires_at);

create table rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key, window_start)
);
