// Aura passes (2026-12-08, Shine: SHAI's Aura gets "free daily allowance plus Pro"). SHAI's general questions go to Aura
// Core (aura-search-api /api/core), which cannot tell who is asking. So before each one the app asks HERE: the request is
// checked the same way as the companion's (App Attest, the caller's tier), one Aura question is counted in the ledger on
// its own subject, and a pass signed with AURA_PASS_SECRET (shared with aura-search-api only) is returned. Core answers a
// SHAI question only with a valid pass. Free: AURA_FREE_PER_DAY (10) a day; Pro and a trial: a high daily ceiling.
// Nothing about the question is sent here; the pass carries a one-way hash of the subject and an expiry.
//
// Reached as POST /api/aura-pass, rewritten to /api/research?op=aura-pass (Vercel Hobby's twelve functions).
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { json, report, readJSONBody } from './_lib.js';
import { authenticate, recordAuth, MeterClass } from './_auth.js';
import { metered } from './_billing.js';
import { resolveCaller } from './_caller.js';

export const AURA_FREE_PER_DAY = Number(process.env.AURA_FREE_PER_DAY || 10);
const PAID_PER_DAY = Number(process.env.AURA_PAID_PER_DAY || 300);
const PASS_SECONDS = 120;

/// "<subjectHash>.<expiresUnix>.<nonce>.<hmac>": Core checks the HMAC and the expiry.
export function signPass(subject, now = Date.now(), secret = process.env.AURA_PASS_SECRET) {
  const sub = createHash('sha256').update(String(subject)).digest('hex').slice(0, 24);
  const exp = Math.floor(now / 1000) + PASS_SECONDS;
  const nonce = randomUUID().replace(/-/g, '').slice(0, 16);
  const body = `${sub}.${exp}.${nonce}`;
  return { pass: `${body}.${createHmac('sha256', secret).update(body).digest('hex')}`, expires: exp };
}

export async function auraPassHandler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  if (!process.env.AURA_PASS_SECRET) return json(res, 503, { error: 'unavailable' });
  let body, rawBody;
  try { ({ body, rawBody } = await readJSONBody(req, 4_000)); } catch { return json(res, 400, { error: 'unreadable body' }); }
  const { op, ...query } = req.query || {};
  void op;
  const auth = await authenticate(req, {
    meterClass: MeterClass.research, path: '/api/aura-pass', query, rawBody,
    allowLegacy: (process.env.COMPANION_ALLOW_LEGACY || 'false').toLowerCase() === 'true'
  });
  recordAuth('aura-pass', auth, req);
  if (!auth.ok) {
    if (auth.retryAfter > 0) res.setHeader('retry-after', String(auth.retryAfter));
    return json(res, auth.status || 401, { error: 'unauthorized' });
  }
  let caller;
  try { caller = await resolveCaller(auth, { installId: body?.installId }); }
  catch (error) { report('aura-pass caller', error); return json(res, 503, { error: 'unavailable' }); }

  const free = caller.tier === 'free';
  const requestId = randomUUID();
  let result;
  try {
    result = await metered({
      // ITS OWN SUBJECT: never touches the companion's count, a photo allowance or a cost cap.
      subject: 'aura:' + caller.subject, subjectKind: caller.subjectKind, deviceSubject: caller.deviceSubject,
      tier: 'aura', budgetTier: 'aura', authPath: auth.path, feature: 'aura', bucket: 'aura', counts: false,
      actionId: requestId, requestId, model: 'aura-core', period: { start: new Date(0), end: 'infinity' }, reserveUSD: 0,
      limits: { costCapUSD: null, dayCostCapUSD: null, burst: null, uncreditedDayCap: free ? AURA_FREE_PER_DAY : PAID_PER_DAY, maxOpen: 4 }
    }, async () => ({ ok: true, httpStatus: 200, usage: null, label: 'pass' }));
  } catch (error) {
    report('aura-pass metering', error);
    return json(res, 503, { error: 'unavailable' });
  }
  if (result.refused) {
    console.log(`[agni-aura-pass] refused=${result.refused.reason} tier=${caller.tier}`);
    return json(res, 429, { error: 'limit', reason: result.refused.reason, tier: free ? 'free' : 'paid', freePerDay: AURA_FREE_PER_DAY });
  }
  console.log(`[agni-aura-pass] ok tier=${caller.tier}`);
  return json(res, 200, { ...signPass(caller.subject), tier: free ? 'free' : 'paid' });
}
