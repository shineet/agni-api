-- Gift codes: which friend redeemed which SHAI offer code (2026-12-03, Shine: "let him see BY NAME which friends
-- redeemed their SHAI offer codes"). Apple never says who used a code, and SHAI has no accounts, so:
--   * every code redemption Apple reports (a transaction with offerType 3) is recorded here by its anonymous
--     subscription subject, with the offer's reference name and the date;
--   * SHAI then asks the person, once and optionally, for a first name, and sends it with the Apple-signed
--     transaction; the server stores it on the same row.
-- No email, no install id, no code. Run this file, then schema-lockdown.sql again (it grants these functions to
-- the service role only).

create table if not exists agni_gift_redemptions (
  subject_id   text primary key,          -- sub:<originalTransactionId> or sbx:... (subjectFor in _storekit.js)
  environment  text,
  offer_id     text,                      -- the offer's reference name, from offerIdentifier
  product_id   text,
  redeemed_at  timestamptz,
  first_name   text,                      -- only when they chose to say
  named_at     timestamptz,
  seen_at      timestamptz not null default now()
);
alter table agni_gift_redemptions enable row level security;

-- Seen in a notification or a sync. Never overwrites a name; keeps the earliest redemption date.
create or replace function agni_gift_seen(
  p_subject text, p_environment text, p_offer text, p_product text, p_redeemed timestamptz
) returns void language sql security definer set search_path = public as $$
  insert into agni_gift_redemptions (subject_id, environment, offer_id, product_id, redeemed_at)
  values (p_subject, p_environment, p_offer, p_product, p_redeemed)
  on conflict (subject_id) do update set
    environment = coalesce(agni_gift_redemptions.environment, excluded.environment),
    offer_id    = coalesce(excluded.offer_id, agni_gift_redemptions.offer_id),
    product_id  = coalesce(excluded.product_id, agni_gift_redemptions.product_id),
    redeemed_at = least(coalesce(agni_gift_redemptions.redeemed_at, excluded.redeemed_at), coalesce(excluded.redeemed_at, agni_gift_redemptions.redeemed_at));
$$;

-- The person's own answer. The caller has already checked the Apple signature and that it was a code.
create or replace function agni_gift_name(
  p_subject text, p_environment text, p_offer text, p_product text, p_redeemed timestamptz, p_name text
) returns void language sql security definer set search_path = public as $$
  insert into agni_gift_redemptions (subject_id, environment, offer_id, product_id, redeemed_at, first_name, named_at)
  values (p_subject, p_environment, p_offer, p_product, p_redeemed, p_name, now())
  on conflict (subject_id) do update set
    first_name = excluded.first_name, named_at = now(),
    offer_id   = coalesce(excluded.offer_id, agni_gift_redemptions.offer_id),
    redeemed_at = least(coalesce(agni_gift_redemptions.redeemed_at, excluded.redeemed_at), coalesce(excluded.redeemed_at, agni_gift_redemptions.redeemed_at));
$$;

create or replace function agni_gift_list()
returns table (environment text, offer_id text, product_id text, redeemed_at timestamptz, first_name text, named_at timestamptz)
language sql security definer set search_path = public as $$
  select g.environment, g.offer_id, g.product_id, g.redeemed_at, g.first_name, g.named_at
    from agni_gift_redemptions g
   order by g.redeemed_at desc nulls last;
$$;
