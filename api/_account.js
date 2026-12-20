// SHAI accounts: Sign in with Apple (SHAI 1.5, 2026-12-20, Shine: "I want to know who all installed so whoever is
// the best and easiest mechanism I will do").
//
//   POST /api/quota?op=account   (App Attest only)
//   { installId, identityToken, rawNonce, authorizationCode?, givenName?, familyName? }
//   200 { account: { name, email, privateEmail } }
//
// WHAT AN ACCOUNT IS FOR. Shine sees who uses SHAI (the Users table on /api/beta-signups), and the free week
// belongs to the Apple account instead of the phone, so a reinstall or a second phone gets no second week (the
// account-based feature App Review 5.1.1(v) asks of a required sign-in).
//
// TRUST. The identity token is a JWT Apple signs: checked here against Apple's published keys (RS256), issuer,
// audience (SHAI's bundle id), expiry, and the nonce (the app sends Apple sha256(rawNonce) and sends this server
// rawNonce, so a token lifted from another app or request cannot be replayed here). The account is linked to the
// DEVICE this App Attest key belongs to, so a reinstall on the same phone (same Keychain install id) is still signed in.
// The name comes from the app: Apple gives it only on the first sign-in and never puts it in the token.
//
// REVOKE ON DELETION. Apple requires an app that offers Sign in with Apple to revoke the user's tokens when they delete
// their account. That needs SHAI's Sign in with Apple key (APPLE_SIWA_KEY_ID, APPLE_SIWA_PRIVATE_KEY, APPLE_TEAM_ID):
// with it, the authorization code is exchanged for a refresh token at sign-in and revoked at deletion. Without it,
// sign-in still works and deletion still deletes; only the revoke is skipped (and reported).
//
// REQUIRED FROM A BUILD. ACCOUNT_REQUIRED_FROM_BUILD (a build number): AI calls from that build up, from a device with
// no account, are refused with 403 accountRequired and the app shows the sign-in. Unset = never required, so the
// server can ship before the app. Older builds are never asked.
//
// SQL: migrations/2026-12-20-accounts.sql (then schema-lockdown.sql again).

import { createHash, createPublicKey, createPrivateKey, sign, verify } from 'node:crypto';
import { json, report } from './_lib.js';
import { supabaseRPC } from './_supabase.js';
import { resolveCaller } from './_caller.js';

const APPLE_ISSUER = 'https://appleid.apple.com';
export const SIWA_AUDIENCE = () => process.env.APPLE_SIWA_AUDIENCE || 'com.shinethankappan.agni';

const b64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

// MARK: - Apple's keys

let keyCache = { at: 0, keys: [] };
/// Apple's signing keys, cached for an hour; fetched again once when a token names a key not in the cache.
async function appleKeys({ fetchImpl = fetch, force = false } = {}) {
  if (!force && keyCache.keys.length && Date.now() - keyCache.at < 3_600_000) return keyCache.keys;
  const r = await fetchImpl(`${APPLE_ISSUER}/auth/keys`);
  if (!r.ok) throw new Error(`apple keys ${r.status}`);
  const j = await r.json();
  keyCache = { at: Date.now(), keys: Array.isArray(j?.keys) ? j.keys : [] };
  return keyCache.keys;
}
export function _resetKeyCache() { keyCache = { at: 0, keys: [] }; }

/// The verified claims of an Apple identity token, or throws with a short reason (never the token).
export async function verifyIdentityToken(token, { rawNonce, audience = SIWA_AUDIENCE(), now = Date.now(), keys, fetchImpl } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('malformed');
  let header, claims;
  try { header = JSON.parse(b64url(parts[0])); claims = JSON.parse(b64url(parts[1])); } catch { throw new Error('malformed'); }
  if (header.alg !== 'RS256' || !header.kid) throw new Error('algorithm');
  let list = keys || await appleKeys({ fetchImpl });
  let jwk = list.find(k => k.kid === header.kid);
  if (!jwk && !keys) { list = await appleKeys({ fetchImpl, force: true }); jwk = list.find(k => k.kid === header.kid); }
  if (!jwk) throw new Error('unknown key');
  const ok = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), b64url(parts[2]));
  if (!ok) throw new Error('signature');
  if (claims.iss !== APPLE_ISSUER) throw new Error('issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(audience)) throw new Error('audience');
  const t = Math.floor(now / 1000);
  if (!(Number(claims.exp) > t)) throw new Error('expired');
  if (Number(claims.iat) > t + 300) throw new Error('issued in the future');
  if (!claims.sub || typeof claims.sub !== 'string') throw new Error('subject');
  if (!rawNonce) throw new Error('nonce');
  const hashed = createHash('sha256').update(String(rawNonce)).digest('hex');
  if (claims.nonce !== hashed) throw new Error('nonce');
  const flag = (v) => v === true || v === 'true';
  return {
    sub: claims.sub.slice(0, 200),
    email: typeof claims.email === 'string' ? claims.email.slice(0, 200).toLowerCase() : null,
    emailVerified: claims.email_verified === undefined ? null : flag(claims.email_verified),
    privateEmail: claims.is_private_email === undefined ? null : flag(claims.is_private_email)
  };
}

// MARK: - Token exchange and revoke (needs SHAI's Sign in with Apple key)

export function siwaConfigured() {
  return !!(process.env.APPLE_SIWA_KEY_ID && process.env.APPLE_SIWA_PRIVATE_KEY && process.env.APPLE_TEAM_ID);
}

/// The client secret Apple's token endpoints want: an ES256 JWT signed with the Sign in with Apple key, 5 minutes.
export function clientSecret({ now = Date.now() } = {}) {
  const pem = String(process.env.APPLE_SIWA_PRIVATE_KEY).replace(/\\n/g, '\n');
  const iat = Math.floor(now / 1000);
  const data = `${enc({ alg: 'ES256', kid: process.env.APPLE_SIWA_KEY_ID })}.${enc({ iss: process.env.APPLE_TEAM_ID, iat, exp: iat + 300, aud: APPLE_ISSUER, sub: SIWA_AUDIENCE() })}`;
  const sig = sign('sha256', Buffer.from(data), { key: createPrivateKey(pem), dsaEncoding: 'ieee-p1363' });
  return `${data}.${sig.toString('base64url')}`;
}

async function appleForm(path, fields, fetchImpl = fetch) {
  const body = new URLSearchParams({ client_id: SIWA_AUDIENCE(), client_secret: clientSecret(), ...fields });
  return fetchImpl(`${APPLE_ISSUER}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
}

/// The refresh token for this sign-in, kept only so it can be revoked when the account is deleted.
export async function exchangeCode(code, { fetchImpl } = {}) {
  const r = await appleForm('/auth/token', { code: String(code), grant_type: 'authorization_code' }, fetchImpl);
  if (!r.ok) throw new Error(`apple token ${r.status}`);
  const j = await r.json();
  return typeof j?.refresh_token === 'string' ? j.refresh_token : null;
}

export async function revokeToken(token, { fetchImpl } = {}) {
  const r = await appleForm('/auth/revoke', { token: String(token), token_type_hint: 'refresh_token' }, fetchImpl);
  if (!r.ok) throw new Error(`apple revoke ${r.status}`);
  return true;
}

// MARK: - Names

/// A name part as Apple or the person gave it: letters, marks, spaces, apostrophes, hyphens, dots; 40 at most.
export function cleanNamePart(raw) {
  const n = String(raw || '').normalize('NFC').replace(/[^\p{L}\p{M} .'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return n || null;
}

// MARK: - The route

export async function linkAccount(req, res, auth, body, { rpc = supabaseRPC, fetchImpl, keys, resolve = resolveCaller, now } = {}) {
  res.setHeader('cache-control', 'no-store, private');
  if (!auth?.keyId) return json(res, 403, { error: { type: 'notOwner', message: 'This phone could not be verified.' } });
  let claims;
  try {
    claims = await verifyIdentityToken(body?.identityToken, { rawNonce: body?.rawNonce, fetchImpl, keys, ...(now ? { now } : {}) });
  } catch (error) {
    report('account token', new Error(`identity token refused: ${error.message}`));
    return json(res, 401, { error: { type: 'signInRefused', message: 'Apple could not confirm this sign-in. Try again.' } });
  }
  // The key's device link must exist before an account can point at it (the same order as op=sync).
  try { await resolve(auth, { installId: body?.installId }); }
  catch (error) { report('account caller', error); return json(res, 503, { error: { type: 'serviceUnavailable', message: 'Could not sign in just now. Try again shortly.' } }); }

  let refresh = null;
  if (body?.authorizationCode && siwaConfigured()) {
    try { refresh = await exchangeCode(body.authorizationCode, { fetchImpl }); }
    catch (error) { report('account code exchange', error); }   // sign-in still counts; only the later revoke is lost
  }
  const build = String(req.headers?.['x-agni-build'] || '').slice(0, 24) || null;
  let row;
  try {
    const rows = await rpc('agni_account_link', {
      p_sub: claims.sub,
      p_given: cleanNamePart(body?.givenName),
      p_family: cleanNamePart(body?.familyName),
      p_email: claims.email,
      p_private: claims.privateEmail,
      p_verified: claims.emailVerified,
      p_key: auth.keyId,
      p_build: build,
      p_refresh: refresh
    });
    row = Array.isArray(rows) ? rows[0] : rows;
  } catch (error) {
    report('account link', new Error('account link failed'));
    return json(res, 503, { error: { type: 'serviceUnavailable', message: 'Could not sign in just now. Try again shortly.' } });
  }
  const name = [row?.given_name, row?.family_name].filter(Boolean).join(' ') || null;
  return json(res, 200, { account: { name, email: row?.email || null, privateEmail: !!row?.email_private, created: !!row?.created } });
}

// MARK: - Required from a build

export function accountRequiredFrom() {
  const n = Number(process.env.ACCOUNT_REQUIRED_FROM_BUILD);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/// Null when this AI call may go, or the refusal to send (sendRefusal shape). Fails OPEN on a database error or a
/// missing migration: a lookup problem must never stop AI for people who are signed in.
export async function accountRefusal(req, auth, { rpc = supabaseRPC } = {}) {
  const from = accountRequiredFrom();
  if (!from || auth?.path !== 'attested' || !auth.keyId) return null;
  const build = Number(String(req.headers?.['x-agni-build'] || '').match(/\d+/)?.[0] || 0);
  if (!build || build < from) return null;
  let has = true;
  try {
    const r = await rpc('agni_account_for_key', { p_key: auth.keyId, p_build: String(build) });
    const row = Array.isArray(r) ? r[0] : r;
    has = !!(row && (row.account_id || typeof row === 'string'));
  } catch (error) {
    report('account lookup', error);
    return null;
  }
  return has ? null : { status: 403, type: 'accountRequired', message: 'Sign in with Apple to use AI in SHAI.' };
}

// MARK: - Deletion

/// Deletes the account this key's device is signed in to, and revokes its Apple token. Never throws: returns what
/// happened, for the deletion result ({ account: 0|1, revoked: true|false|null }).
export async function deleteAccount(keyId, { rpc = supabaseRPC, fetchImpl } = {}) {
  let row;
  try {
    const rows = await rpc('agni_account_delete', { p_key: keyId });
    row = Array.isArray(rows) ? rows[0] : rows;
  } catch (error) {
    report('account delete', new Error('account delete failed'));
    return { account: 0, revoked: null, failed: true };
  }
  if (!row?.account_id) return { account: 0, revoked: null };
  let revoked = null;
  if (row.refresh_token && siwaConfigured()) {
    try { revoked = await revokeToken(row.refresh_token, { fetchImpl }); }
    catch (error) { report('account revoke', error); revoked = false; }
  } else if (!siwaConfigured()) {
    report('account revoke', new Error('Sign in with Apple key not configured: token not revoked'));
  }
  return { account: 1, revoked };
}
