-- Search speed, 2026-12-06: one database trip per signed read/research request.
--
-- agni_attest_begin_gate = agni_attest_begin + agni_attest_gate_class, in one
-- call and one transaction. It CALLS the two existing functions rather than
-- copying them, so the claim rule, the revocation check, the counter window and
-- the allowances stay written in exactly one place each.
--
-- The caller (api/_auth.js) has already verified the assertion's signature
-- against the key's public key, which a warm server instance remembers. Order
-- here: claim the challenge, refuse an unknown or revoked key or a stale
-- challenge, and only then run the gate, which advances the counter. A refused
-- request does not reach the gate, exactly as on the two-call path, where the
-- server stops after a failed begin.

create or replace function agni_attest_begin_gate(
  p_key_id            text,
  p_nonce             text,
  p_max_age_seconds   integer,
  p_counter           bigint,
  p_class             text,
  p_per_minute        integer,
  p_per_day           integer
) returns table (
  known boolean, claimed boolean, revoked boolean, environment text, unlimited boolean,
  allowed boolean, reason text, retry_after integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  b record;
  g record;
begin
  select * into b from agni_attest_begin(p_key_id, p_nonce, p_max_age_seconds) limit 1;
  if not found then
    return query select false, false, false, null::text, false, false, 'unknown_key'::text, 0;
    return;
  end if;
  if not b.claimed or b.revoked then
    return query select true, b.claimed, b.revoked, b.environment, b.unlimited, false, 'refused'::text, 0;
    return;
  end if;

  select * into g from agni_attest_gate_class(
    p_key_id, p_counter, p_class, p_per_minute, p_per_day, 0, 0, 0) limit 1;
  return query select true, true, false, b.environment, b.unlimited,
                      coalesce(g.allowed, false), g.reason, coalesce(g.retry_after, 0);
end;
$$;

-- Server-only, like every other attest function.
revoke all on function agni_attest_begin_gate(text, text, integer, bigint, text, integer, integer) from public, anon, authenticated;
grant execute on function agni_attest_begin_gate(text, text, integer, bigint, text, integer, integer) to service_role;

-- agni_attest_begin deletes day-old challenges on EVERY call, and nothing
-- indexed issued_at, so each signed request scanned the whole table. Small
-- today; an index keeps it small as SHAI grows.
create index if not exists agni_attest_challenges_issued_at on agni_attest_challenges (issued_at);
