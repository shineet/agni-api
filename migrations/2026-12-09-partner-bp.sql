-- Blood pressure readings handed to the partner's phone (SHAI, 2026-12-09). NOT RUN. Run in the Supabase SQL editor of
-- the Agni project (nglfxnzxseshrklypxhg; check the project name first), THEN re-run schema-lockdown.sql, THEN deploy.
-- One table and three functions are new; agni_snore_unpair is replaced only to also delete these rows.
--
-- WHY. One Bluetooth cuff talks to ONE phone (the A&D UA-651BLE keeps only the last phone paired with it). Shine and Nadia
-- share it: a reading of hers lands on his phone, he taps "Send to Nadia", and her SHAI collects it when it opens. The two
-- phones are already paired for snoring (agni_snore_pairs), and that pairing is the only one used: no new code to type.
--
-- WHAT IS KEPT. Only until the partner's phone collects it, and 14 days at most: who sent it and to whom (device subjects),
-- the reading's id, time, systolic, diastolic and pulse. No name, no note. Collected rows are deleted in the same call.
-- Unpairing deletes both phones' rows; "delete my data" deletes the phone's rows either way.

create table if not exists agni_partner_bp (
  recipient text not null,                 -- dev:<install id> of the partner's phone
  sender text not null,
  id text not null,                        -- the reading's own id, so sending twice keeps one
  reading jsonb not null,                  -- {"at": iso, "sys": int, "dia": int, "pulse": int|null}
  created_at timestamptz not null default now(),
  primary key (recipient, id)
);
create index if not exists agni_partner_bp_created on agni_partner_bp (created_at);
alter table agni_partner_bp enable row level security;

-- A reading for the partner's phone. Refused unless paired; at most 200 waiting per phone.
create or replace function agni_bp_send(p_device text, p_id text, p_reading jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare other text;
begin
  delete from agni_partner_bp where created_at < now() - interval '14 days';
  select partner into other from agni_snore_pairs where device = p_device and partner is not null;
  if other is null then return jsonb_build_object('error', 'not_paired'); end if;
  if (select count(*) from agni_partner_bp where recipient = other) >= 200 then return jsonb_build_object('error', 'full'); end if;
  insert into agni_partner_bp (recipient, sender, id, reading) values (other, p_device, p_id, p_reading)
    on conflict (recipient, id) do nothing;
  return jsonb_build_object('sent', true);
end $$;

-- What the partner sent this phone, deleted as it is handed over. Only from the phone it is paired with now.
create or replace function agni_bp_take(p_device text) returns jsonb
language sql security definer set search_path = public as $$
  with gone as (delete from agni_partner_bp b using agni_snore_pairs p
                where b.recipient = p_device and p.device = p_device and b.sender = p.partner
                returning b.id, b.reading)
  select jsonb_build_object('readings', coalesce((select jsonb_agg(jsonb_build_object('id', id) || reading) from gone), '[]'::jsonb));
$$;

-- "Delete my data": every row this phone sent or was sent.
create or replace function agni_bp_forget(p_device text) returns jsonb
language sql security definer set search_path = public as $$
  with gone as (delete from agni_partner_bp where recipient = p_device or sender = p_device returning 1)
  select jsonb_build_object('readings', (select count(*) from gone));
$$;

-- As in 2026-11-26-snore-partners.sql, plus: both phones' waiting readings go too.
create or replace function agni_snore_unpair(p_device text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare other text;
begin
  select partner into other from agni_snore_pairs where device = p_device;
  delete from agni_snore_nights where device = p_device or device = other;
  delete from agni_partner_bp where recipient in (p_device, other) or sender in (p_device, other);
  delete from agni_snore_pairs where device = p_device or device = other;
  return jsonb_build_object('unpaired', true);
end $$;

-- Then: run schema-lockdown.sql again, so these are callable by the server (service_role) only.
