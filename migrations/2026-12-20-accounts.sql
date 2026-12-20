-- SHAI accounts: Sign in with Apple (SHAI 1.5, 2026-12-20). api/_account.js.
-- Additive: two tables, five functions. No existing row or function changes. The server tolerates this not being
-- applied (no account is ever required, and the free week stays per device), so deploy and migration may happen in
-- either order. Run schema-lockdown.sql afterwards (it covers every agni* object; the grants below say the same).
--
-- One account per Apple ID ('apl:' + Apple's stable user id). A DEVICE (dev:<Keychain install id>) belongs to at most one
-- account; every App Attest key on that device acts for it, so a reinstall on the same phone stays signed in.
-- The free week lives on the account: an account's week is the earliest of its own and that of any device that joins
-- it, so neither a new Apple ID on a used phone nor a used Apple ID on a new phone gets a second week.

create table if not exists agni_accounts (
  account_id          text primary key,              -- apl:<Apple user id>
  apple_sub           text not null unique,
  given_name          text,                          -- only from the first sign-in (Apple sends it once)
  family_name         text,
  email               text,                          -- may be an Apple relay address
  email_private       boolean,
  email_verified      boolean,
  welcome_started_at  timestamptz,
  refresh_token       text,                          -- only to revoke at deletion; never returned except to delete
  first_build         text,
  last_build          text,
  created_at          timestamptz not null default now(),
  last_seen_at        timestamptz not null default now()
);
alter table agni_accounts enable row level security;

create table if not exists agni_account_devices (
  device_subject  text primary key references agni_subjects(subject_id) on delete cascade,
  account_id      text not null references agni_accounts(account_id) on delete cascade,
  linked_at       timestamptz not null default now(),
  last_seen_at    timestamptz not null default now()
);
alter table agni_account_devices enable row level security;
create index if not exists agni_account_devices_account on agni_account_devices (account_id);

-- Signs this key's device in to the Apple account, creating the account on first sight. Never overwrites a name with
-- nothing; the device moves if it was signed in to another Apple ID; the week carries over (earliest wins).
create or replace function agni_account_link(
  p_sub text, p_given text, p_family text, p_email text, p_private boolean, p_verified boolean,
  p_key text, p_build text, p_refresh text
) returns table (account_id text, given_name text, family_name text, email text, email_private boolean,
                 welcome_started_at timestamptz, created boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_dev text;
  v_acc text := 'apl:' || p_sub;
  v_new boolean;
begin
  select k.device_subject into v_dev from agni_key_links k where k.key_id = p_key;
  if v_dev is null then raise exception 'key not linked'; end if;

  insert into agni_accounts as a (account_id, apple_sub, given_name, family_name, email, email_private, email_verified,
                                  refresh_token, first_build, last_build)
  values (v_acc, p_sub, p_given, p_family, p_email, p_private, p_verified, p_refresh, p_build, p_build)
  on conflict on constraint agni_accounts_pkey do update set
    given_name     = coalesce(a.given_name, excluded.given_name),
    family_name    = coalesce(a.family_name, excluded.family_name),
    email          = coalesce(excluded.email, a.email),
    email_private  = coalesce(excluded.email_private, a.email_private),
    email_verified = coalesce(excluded.email_verified, a.email_verified),
    refresh_token  = coalesce(excluded.refresh_token, a.refresh_token),
    last_build     = coalesce(excluded.last_build, a.last_build),
    last_seen_at   = now()
  returning (xmax = 0) into v_new;

  insert into agni_account_devices as d (device_subject, account_id) values (v_dev, v_acc)
  on conflict on constraint agni_account_devices_pkey do update set account_id = excluded.account_id, last_seen_at = now();

  update agni_accounts a
     set welcome_started_at = least(a.welcome_started_at, s.welcome_started_at)
    from agni_subjects s
   where a.account_id = v_acc and s.subject_id = v_dev and s.welcome_started_at is not null;

  return query
    select a.account_id, a.given_name, a.family_name, a.email, a.email_private, a.welcome_started_at, v_new
      from agni_accounts a where a.account_id = v_acc;
end;
$$;

-- The account this key's device is signed in to (no row: none). Notes the build and the time at most once an hour.
create or replace function agni_account_for_key(p_key text, p_build text)
returns table (account_id text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_acc text;
begin
  select d.account_id into v_acc
    from agni_key_links k join agni_account_devices d on d.device_subject = k.device_subject
   where k.key_id = p_key;
  if v_acc is null then return; end if;
  update agni_accounts a set last_seen_at = now(), last_build = coalesce(p_build, a.last_build)
   where a.account_id = v_acc and a.last_seen_at < now() - interval '1 hour';
  update agni_account_devices d set last_seen_at = now()
    from agni_key_links k
   where k.key_id = p_key and d.device_subject = k.device_subject and d.last_seen_at < now() - interval '1 hour';
  return query select v_acc;
end;
$$;

-- The free week of the account this key's device is signed in to (no row: not signed in, use the device's own week).
-- p_start starts it once, never moves it, and also marks the device, so the device rules (DeviceCheck) agree.
create or replace function agni_account_welcome(p_key text, p_start boolean)
returns table (account_id text, welcome_started_at timestamptz, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_dev text; v_acc text;
begin
  select k.device_subject, d.account_id into v_dev, v_acc
    from agni_key_links k join agni_account_devices d on d.device_subject = k.device_subject
   where k.key_id = p_key;
  if v_acc is null then return; end if;
  if p_start then
    update agni_accounts a
       set welcome_started_at = coalesce(a.welcome_started_at, (select s.welcome_started_at from agni_subjects s where s.subject_id = v_dev), now())
     where a.account_id = v_acc;
    update agni_subjects s
       set welcome_started_at = coalesce(s.welcome_started_at, now()), updated_at = now()
     where s.subject_id = v_dev and s.kind = 'device';
  end if;
  return query
    select a.account_id, a.welcome_started_at, s.created_at
      from agni_accounts a, agni_subjects s
     where a.account_id = v_acc and s.subject_id = v_dev;
end;
$$;

-- Deletes the account this key's device is signed in to (its device links go with it) and hands back the refresh
-- token once, so the server can revoke it with Apple.
create or replace function agni_account_delete(p_key text)
returns table (account_id text, refresh_token text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_acc text; v_tok text;
begin
  select d.account_id into v_acc
    from agni_key_links k join agni_account_devices d on d.device_subject = k.device_subject
   where k.key_id = p_key;
  if v_acc is null then return; end if;
  delete from agni_accounts a where a.account_id = v_acc returning a.refresh_token into v_tok;
  return query select v_acc, v_tok;
end;
$$;

-- Shine's Users table (api/beta-signups.js): every account, newest first, with its newest subscription across its
-- devices. Never the refresh token.
create or replace function agni_account_list()
returns table (account_id text, given_name text, family_name text, email text, email_private boolean,
               created_at timestamptz, last_seen_at timestamptz, last_build text, devices integer,
               welcome_started_at timestamptz, product_id text, expires_date timestamptz, is_trial boolean,
               environment text, revocation_date timestamptz)
language sql security definer set search_path = public as $$
  select a.account_id, a.given_name, a.family_name, a.email, a.email_private, a.created_at, a.last_seen_at, a.last_build,
         (select count(*)::integer from agni_account_devices d where d.account_id = a.account_id),
         a.welcome_started_at, sub.product_id, sub.expires_date, sub.is_trial, sub.environment, sub.revocation_date
    from agni_accounts a
    left join lateral (
      select s.product_id, s.expires_date, s.is_trial, s.environment, s.revocation_date
        from agni_account_devices d
        join agni_key_links k on k.device_subject = d.device_subject
        join agni_subjects s on s.subject_id = k.subscription_subject
       where d.account_id = a.account_id
       order by s.expires_date desc nulls last
       limit 1
    ) sub on true
   order by a.created_at desc
   limit 5000;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'agni_account_link(text, text, text, text, boolean, boolean, text, text, text)',
    'agni_account_for_key(text, text)',
    'agni_account_welcome(text, boolean)',
    'agni_account_delete(text)',
    'agni_account_list()'
  ] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke execute on function %s from authenticated', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on agni_accounts, agni_account_devices from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on agni_accounts, agni_account_devices from authenticated'; end if;
end $$;
