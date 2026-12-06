-- Withings blood pressure (SHAI 1.5, 2026-12-05). NOT RUN. Run in the Supabase SQL editor of the Agni project
-- (nglfxnzxseshrklypxhg; check the project name first), THEN re-run schema-lockdown.sql, THEN deploy the server.
-- Additive only: two tables, five functions, nothing existing is changed.
--
-- WHAT IS KEPT. For a phone that connected Withings: its device subject, the Withings user id, and the Withings
-- access and refresh tokens, ENCRYPTED by the server (AES-256-GCM, key WITHINGS_TOKEN_KEY on Vercel, never here),
-- with when the access token expires. A sign-in in progress keeps a random state for ten minutes. NO READINGS:
-- the server fetches them from Withings when the phone asks and passes them straight through.
-- Disconnecting, or "delete my data", deletes the row.

create table if not exists agni_withings_links (
  device text primary key,                 -- dev:<install id>
  withings_user text not null,
  access_enc text not null,
  refresh_enc text not null,
  expires_at timestamptz not null,
  scope text,
  linked_at timestamptz not null default now(),
  refreshed_at timestamptz
);

create table if not exists agni_withings_states (
  state text primary key,
  device text not null,
  expires_at timestamptz not null
);
create index if not exists agni_withings_states_expires on agni_withings_states (expires_at);

alter table agni_withings_links enable row level security;
alter table agni_withings_states enable row level security;

-- A sign-in begins: one state per phone at a time, ten minutes.
create or replace function agni_withings_state_put(p_device text, p_state text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  delete from agni_withings_states where device = p_device or expires_at < now();
  insert into agni_withings_states (state, device, expires_at) values (p_state, p_device, now() + interval '10 minutes');
  return jsonb_build_object('kept', true);
end $$;

-- Withings sends the browser back with the state: whose it was, used once.
create or replace function agni_withings_state_take(p_state text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d text;
begin
  delete from agni_withings_states where state = p_state and expires_at > now() returning device into d;
  if d is null then return jsonb_build_object('error', 'no_such_state'); end if;
  return jsonb_build_object('device', d);
end $$;

-- Tokens in (first link, or after a refresh: Withings hands out a new refresh token every time).
create or replace function agni_withings_link_put(p_device text, p_user text, p_access text, p_refresh text,
                                                  p_expires timestamptz, p_scope text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  insert into agni_withings_links (device, withings_user, access_enc, refresh_enc, expires_at, scope)
    values (p_device, p_user, p_access, p_refresh, p_expires, p_scope)
    on conflict (device) do update set withings_user = excluded.withings_user, access_enc = excluded.access_enc,
      refresh_enc = excluded.refresh_enc, expires_at = excluded.expires_at, scope = excluded.scope,
      refreshed_at = case when agni_withings_links.withings_user = excluded.withings_user then now() else null end,
      linked_at = case when agni_withings_links.withings_user = excluded.withings_user then agni_withings_links.linked_at else now() end;
  return jsonb_build_object('kept', true);
end $$;

create or replace function agni_withings_link_get(p_device text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r agni_withings_links;
begin
  select * into r from agni_withings_links where device = p_device;
  if r.device is null then return jsonb_build_object('linked', false); end if;
  return jsonb_build_object('linked', true, 'user', r.withings_user, 'access', r.access_enc, 'refresh', r.refresh_enc,
                            'expires', r.expires_at, 'since', r.linked_at);
end $$;

-- Disconnect, and "delete my data".
create or replace function agni_withings_forget(p_device text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from agni_withings_links where device = p_device;
  get diagnostics n = row_count;
  delete from agni_withings_states where device = p_device;
  return jsonb_build_object('deleted', n);
end $$;
