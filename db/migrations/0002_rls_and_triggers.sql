-- change_log is append-only at the database level
create function change_log_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'change_log is append-only';
end $$;

create trigger change_log_no_update_delete before update or delete on change_log
  for each row execute function change_log_immutable();

-- row-level security on EVERY table, with no policies:
-- the auto-generated Supabase data API can then never read or write anything
alter table clinics enable row level security;
alter table users enable row level security;
alter table doctors enable row level security;
alter table doctor_schedules enable row level security;
alter table appointments enable row level security;
alter table pending_actions enable row level security;
alter table chat_messages enable row level security;
alter table change_log enable row level security;
alter table sessions enable row level security;
alter table rate_limits enable row level security;

-- remove public-API privileges where those roles exist (Supabase); harmless elsewhere
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema public from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on all tables in schema public from authenticated;
  end if;
end $$;
