// Withings blood pressure, read straight from the person's Withings account (SHAI 1.5).
//
//   POST /api/withings            (rewritten to /api/quota?op=withings; App Attest only)
//   { installId, action, ... }
//     start                 -> { url }                 open in ASWebAuthenticationSession; ends at shai-withings://done
//     status                -> { linked, since? }
//     readings { since? }   -> { linked, readings: [{ id, at, sys, dia, pulse? }] }   since: seconds, last update seen
//     disconnect            -> { deleted }
//
//   GET /api/withings-callback    (rewritten to /api/quota?op=withings-callback; called by the browser, not the app)
//     Withings sends the browser here with ?code&state. The code (valid 30 seconds) is exchanged at once, the tokens
//     are kept against the phone that started, and the browser is sent to shai-withings://done?result=ok|denied|...
//
// WHY THE SERVER. The exchange needs the Withings client secret, which cannot ship inside the app. The secret and
// the token key live in Vercel env (WITHINGS_CLIENT_ID, WITHINGS_CLIENT_SECRET, WITHINGS_TOKEN_KEY).
//
// WHAT IS KEPT: migrations/2026-12-05-withings.sql. Tokens are encrypted here before they reach the database.
// Readings are never stored: they pass through from Withings to the phone.
//
// WHY ITS OWN FUNCTION IS NOT ONE: the Hobby plan's twelve functions (see _snore.js).

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { json } from './_lib.js';
import { authenticate, recordAuth, MeterClass } from './_auth.js';
import { supabaseRPC } from './_supabase.js';
import { resolveCaller } from './_caller.js';

export const WITHINGS = {
  authorize: 'https://account.withings.com/oauth2_user/authorize2',
  oauth: 'https://wbsapi.withings.net/v2/oauth2',
  signature: 'https://wbsapi.withings.net/v2/signature',
  measure: 'https://wbsapi.withings.net/measure',
  scope: 'user.metrics',
  appReturn: 'shai-withings://done',
  // Withings measure types: 9 diastolic, 10 systolic (mmHg), 11 heart pulse (bpm).
  types: { dia: 9, sys: 10, pulse: 11 },
  maxPages: 10
};

const env = (k) => (process.env[k] || '').trim();
export function withingsConfigured() {
  return !!(env('WITHINGS_CLIENT_ID') && env('WITHINGS_CLIENT_SECRET') && tokenKey());
}
export function redirectURI() {
  return env('WITHINGS_REDIRECT_URI') || 'https://agni-api.vercel.app/api/withings-callback';
}

// MARK: Tokens at rest

function tokenKey() {
  const raw = env('WITHINGS_TOKEN_KEY');
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64');
  return key.length === 32 ? key : null;
}

/// AES-256-GCM, "v1.<iv>.<tag>.<data>" in base64url.
export function seal(text, key = tokenKey()) {
  if (!key) throw new Error('WITHINGS_TOKEN_KEY is not set or not 32 bytes');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

export function open(sealed, key = tokenKey()) {
  if (!key) throw new Error('WITHINGS_TOKEN_KEY is not set or not 32 bytes');
  const [v, iv, tag, data] = String(sealed || '').split('.');
  if (v !== 'v1' || !iv || !tag || data === undefined) throw new Error('not a sealed token');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}

// MARK: Readings

/// Withings measure groups to blood pressure readings. A group without both pressures is not a reading.
/// Real value = value * 10^unit. Newest first, one per group id.
export function readingsFrom(groups) {
  const out = new Map();
  for (const g of Array.isArray(groups) ? groups : []) {
    if (!g || !Number.isFinite(g.date)) continue;
    if (g.category !== undefined && g.category !== 1) continue;   // 2 = a goal the person set, not a measurement
    const v = {};
    for (const m of Array.isArray(g.measures) ? g.measures : []) {
      if (!Number.isFinite(m?.value) || !Number.isFinite(m?.unit)) continue;
      v[m.type] = m.value * Math.pow(10, m.unit);
    }
    const sys = v[WITHINGS.types.sys], dia = v[WITHINGS.types.dia], pulse = v[WITHINGS.types.pulse];
    if (!(sys > 40 && sys < 300 && dia > 20 && dia < 200)) continue;
    const r = { id: String(g.grpid ?? g.date), at: g.date, sys: Math.round(sys), dia: Math.round(dia) };
    if (pulse > 20 && pulse < 250) r.pulse = Math.round(pulse);
    out.set(r.id, r);
  }
  return [...out.values()].sort((a, b) => b.at - a.at);
}

export function authorizeURL(state) {
  const q = new URLSearchParams({
    response_type: 'code', client_id: env('WITHINGS_CLIENT_ID'), scope: WITHINGS.scope,
    redirect_uri: redirectURI(), state
  });
  return `${WITHINGS.authorize}?${q}`;
}

export function appReturn(result) {
  return `${WITHINGS.appReturn}?result=${encodeURIComponent(result)}`;
}

// MARK: Withings calls

async function post(url, fields, accessToken, fetchImpl = fetch) {
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const r = await fetchImpl(url, { method: 'POST', headers, body: new URLSearchParams(fields).toString(),
                                   signal: AbortSignal.timeout(12000) });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = null; }
  if (!j) throw new Error(`withings ${r.status} not json`);
  return j;   // { status, body }; status 0 is success, 401 an invalid token
}

/// Signed requests (Withings "sign your requests"): a nonce, then HMAC-SHA256 with the client secret over the
/// values of action, client_id and nonce, comma-joined. Only used when WITHINGS_SIGN=1.
export function sign(values, secret) {
  return createHmac('sha256', secret).update(values.join(',')).digest('hex');
}
async function signedFields(action, fetchImpl) {
  const id = env('WITHINGS_CLIENT_ID'), secret = env('WITHINGS_CLIENT_SECRET');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const n = await post(WITHINGS.signature, { action: 'getnonce', client_id: id, timestamp,
                                             signature: sign(['getnonce', id, timestamp], secret) }, null, fetchImpl);
  const nonce = n?.body?.nonce;
  if (n?.status !== 0 || !nonce) throw new Error(`withings nonce status ${n?.status}`);
  return { nonce, signature: sign([action, id, nonce], secret) };
}

async function requestToken(grant, fetchImpl = fetch) {
  const fields = { action: 'requesttoken', client_id: env('WITHINGS_CLIENT_ID'),
                   client_secret: env('WITHINGS_CLIENT_SECRET'), ...grant };
  if (env('WITHINGS_SIGN') === '1') Object.assign(fields, await signedFields('requesttoken', fetchImpl));
  const j = await post(WITHINGS.oauth, fields, null, fetchImpl);
  const b = j?.body;
  if (j?.status !== 0 || !b?.access_token || !b?.refresh_token) throw new Error(`withings token status ${j?.status}`);
  return { user: String(b.userid), access: b.access_token, refresh: b.refresh_token,
           expires: new Date(Date.now() + (Number(b.expires_in) || 10800) * 1000).toISOString(), scope: b.scope || null };
}

async function keep(device, t) {
  return supabaseRPC('agni_withings_link_put', { p_device: device, p_user: t.user, p_access: seal(t.access),
    p_refresh: seal(t.refresh), p_expires: t.expires, p_scope: t.scope });
}

/// The link with a usable access token, refreshed when it is within a minute of expiring (or forced).
/// Withings rotates the refresh token on every refresh; the old one stays valid for a while, so two refreshes
/// racing both succeed.
async function usableLink(device, { force = false, fetchImpl = fetch } = {}) {
  const row = await supabaseRPC('agni_withings_link_get', { p_device: device });
  if (!row?.linked) return null;
  if (!force && Date.parse(row.expires) - 60_000 > Date.now()) return { access: open(row.access), since: row.since };
  const t = await requestToken({ grant_type: 'refresh_token', refresh_token: open(row.refresh) }, fetchImpl);
  await keep(device, t);
  return { access: t.access, since: row.since };
}

async function fetchReadings(access, since, fetchImpl = fetch) {
  const groups = [];
  let offset = 0;
  for (let page = 0; page < WITHINGS.maxPages; page++) {
    const fields = { action: 'getmeas', meastypes: '9,10,11', category: '1' };
    if (since > 0) fields.lastupdate = String(Math.floor(since));
    if (offset) fields.offset = String(offset);
    const j = await post(WITHINGS.measure, fields, access, fetchImpl);
    if (j?.status === 401) return { expired: true };
    if (j?.status !== 0) throw new Error(`withings getmeas status ${j?.status}`);
    groups.push(...(j.body?.measuregrps || []));
    if (!j.body?.more || !j.body?.offset) break;
    offset = j.body.offset;
  }
  return { readings: readingsFrom(groups) };
}

// MARK: Handlers

export function validateWithings(action, body) {
  switch (action) {
    case 'start': case 'status': case 'disconnect': return null;
    case 'readings': {
      if (body.since === undefined || body.since === null) return null;
      const s = Number(body.since);
      return Number.isFinite(s) && s >= 0 && s < 4e9 ? null : 'since must be seconds since 1970';
    }
    default: return 'unknown action';
  }
}

export async function withingsHandler(req, res, rawBody, body) {
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only.' });
  const { op, ...query } = req.query || {};
  void op;
  const auth = await authenticate(req, { meterClass: MeterClass.read, path: '/api/withings', query, rawBody, allowLegacy: false });
  recordAuth('withings', auth, req);
  if (!auth.ok) {
    if (auth.retryAfter > 0) res.setHeader('retry-after', String(auth.retryAfter));
    return json(res, auth.status || 401, { error: 'unauthorized' });
  }
  const action = String(body?.action || '');
  const problem = validateWithings(action, body || {});
  if (problem) return json(res, 400, { error: 'invalid', reason: problem });
  if (!withingsConfigured()) return json(res, 503, { error: 'not_configured' });

  let device;
  try {
    device = (await resolveCaller(auth, { installId: body.installId })).deviceSubject;
  } catch (e) {
    console.error('[agni-withings] caller', e?.message);
    return json(res, 503, { error: 'unavailable' });
  }
  if (!device) return json(res, 401, { error: 'unauthorized' });

  try {
    if (action === 'start') {
      const state = randomBytes(24).toString('base64url');
      await supabaseRPC('agni_withings_state_put', { p_device: device, p_state: state });
      console.log('[agni-withings] start ok');
      return json(res, 200, { url: authorizeURL(state) });
    }
    if (action === 'status') {
      const row = await supabaseRPC('agni_withings_link_get', { p_device: device });
      return json(res, 200, row?.linked ? { linked: true, since: row.since } : { linked: false });
    }
    if (action === 'disconnect') {
      const r = await supabaseRPC('agni_withings_forget', { p_device: device });
      console.log('[agni-withings] disconnect ok');
      return json(res, 200, { deleted: r?.deleted ?? 0 });
    }
    // readings
    let link;
    try { link = await usableLink(device); }
    catch (e) {
      // The refresh token is dead (revoked in Withings, or a year unused): the link is gone, say so once.
      console.error('[agni-withings] refresh failed', e?.message);
      await supabaseRPC('agni_withings_forget', { p_device: device });
      return json(res, 200, { linked: false, reason: 'relink' });
    }
    if (!link) return json(res, 200, { linked: false });
    let got = await fetchReadings(link.access, Number(body.since) || 0);
    if (got.expired) {
      link = await usableLink(device, { force: true });
      got = await fetchReadings(link.access, Number(body.since) || 0);
      if (got.expired) return json(res, 503, { error: 'unavailable' });
    }
    // Counts only in the log: never a reading or a token.
    console.log(`[agni-withings] readings ok ${got.readings.length}`);
    return json(res, 200, { linked: true, readings: got.readings });
  } catch (e) {
    console.error(`[agni-withings] ${action} failed`, e?.message);
    return json(res, 503, { error: 'unavailable' });
  }
}

/// The browser, back from Withings. Always ends at the app's return address, with a result word only.
export async function withingsCallback(req, res, { fetchImpl = fetch } = {}) {
  const back = (result) => { res.statusCode = 302; res.setHeader('location', appReturn(result));
                             res.setHeader('cache-control', 'no-store'); res.end(); };
  if (req.method === 'HEAD') { res.statusCode = 200; return res.end(); }
  if (req.method !== 'GET') { res.statusCode = 405; return res.end(); }
  const q = req.query || {};
  const state = String(q.state || '');
  if (!state) return back('failed');
  let device;
  try {
    const r = await supabaseRPC('agni_withings_state_take', { p_state: state });
    device = r?.device;
  } catch (e) { console.error('[agni-withings] state', e?.message); return back('failed'); }
  if (!device) return back('expired');
  if (q.error) return back(String(q.error) === 'access_denied' ? 'denied' : 'failed');
  if (!q.code) return back('failed');
  try {
    const t = await requestToken({ grant_type: 'authorization_code', code: String(q.code), redirect_uri: redirectURI() }, fetchImpl);
    await keep(device, t);
    console.log('[agni-withings] linked');
    return back('ok');
  } catch (e) {
    console.error('[agni-withings] exchange failed', e?.message);
    return back('failed');
  }
}
