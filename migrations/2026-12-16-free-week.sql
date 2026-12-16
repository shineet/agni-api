-- SHAI 1.4 free first week (2026-12-16, Shine: "7 days free before asking them to subscribe").
-- Additive: one column, one function. Nothing existing changes, no rows are touched.
-- The server code tolerates this not being applied (no week is given), so the order of
-- deploy and migration does not matter. Run schema-lockdown.sql afterwards.

alter table agni_subjects add column if not exists welcome_started_at timestamptz;

-- Reads the device's free week, and starts it when p_start is true and it has none.
-- A week is started once and never moved or restarted.
create or replace function agni_welcome(p_subject text, p_start boolean)
returns table (welcome_started_at timestamptz, created_at timestamptz)
language plpgsql
security definer
as $$
begin
  if p_start then
    update agni_subjects s
       set welcome_started_at = coalesce(s.welcome_started_at, now()), updated_at = now()
     where s.subject_id = p_subject and s.kind = 'device';
  end if;
  return query select s.welcome_started_at, s.created_at from agni_subjects s where s.subject_id = p_subject;
end;
$$;

revoke execute on function agni_welcome(text, boolean) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function agni_welcome(text, boolean) from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke execute on function agni_welcome(text, boolean) from authenticated'; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function agni_welcome(text, boolean) to service_role'; end if;
end $$;
