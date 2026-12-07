// The one-trip path for signed read/research requests (search speed, 2026-12-06).
//
// What must hold: a warm instance makes ONE database call instead of two, and
// it refuses exactly what the two-call path refuses (bad signature, stale or
// reused challenge, revoked key, a gate refusal), falls back to the original
// path when it cannot help, and never takes it for AI.
//
//   node --test test/auth-one-trip.test.mjs

import './helpers/no-network.mjs';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createSign, generateKeyPairSync } from 'node:crypto';

process.env.APP_ATTEST_APP_ID = 'B2WG3MN7S3.com.shinethankappan.agni';
process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
const { authenticate, canonicalRequest, MeterClass, _forgetKeysForTests, _rememberKeyForTests } =
  await import('../api/_auth.js');

const APP_ID = process.env.APP_ATTEST_APP_ID;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

function authenticatorData(counter) {
  const header = Buffer.alloc(5);
  header.writeUInt32BE(counter, 1);
  return Buffer.concat([createHash('sha256').update(APP_ID).digest(), header]);
}
function bytes(b) {
  if (b.length < 24) return Buffer.concat([Buffer.from([0x40 + b.length]), b]);
  if (b.length < 256) return Buffer.concat([Buffer.from([0x58, b.length]), b]);
  const len = Buffer.alloc(2); len.writeUInt16BE(b.length);
  return Buffer.concat([Buffer.from([0x59]), len, b]);
}
function text(s) { const b = Buffer.from(s); return Buffer.concat([Buffer.from([0x60 + b.length]), b]); }

function signedRequest({ q = 'biriyani', counter = 9, key = privateKey, challenge = Buffer.alloc(32, 7) } = {}) {
  const query = { q };
  const canonical = canonicalRequest('GET', '/api/dishes', query, '');
  const clientData = Buffer.concat([challenge, createHash('sha256').update(canonical).digest()]);
  const authData = authenticatorData(counter);
  const nonce = createHash('sha256')
    .update(Buffer.concat([authData, createHash('sha256').update(clientData).digest()])).digest();
  const signature = createSign('SHA256').update(nonce).sign(key);
  const assertion = Buffer.concat([Buffer.from([0xa2]), text('signature'), bytes(signature),
    text('authenticatorData'), bytes(authData)]);
  return {
    method: 'GET', query,
    headers: {
      'x-agni-key-id': 'KEY1',
      'x-agni-assertion': assertion.toString('base64'),
      'x-agni-challenge': challenge.toString('base64'),
      'x-forwarded-for': '1.2.3.4'
    },
    socket: {}
  };
}

let calls;
let answers;
const realFetch = globalThis.fetch;
beforeEach(() => {
  calls = [];
  answers = {};
  _forgetKeysForTests();
  globalThis.fetch = async (url, options = {}) => {
    const fn = String(url).split('/').pop();
    calls.push({ fn, args: JSON.parse(options.body || '{}') });
    const answer = answers[fn];
    if (answer instanceof Error) {
      return new Response(JSON.stringify({ code: 'PGRST202', message: answer.message }), { status: 404 });
    }
    return new Response(JSON.stringify(answer ?? null), { status: 200, headers: { 'content-type': 'application/json' } });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const begin = (over = {}) => [{ claimed: true, public_key_pem: publicKeyPem, counter: 3, environment: 'production',
  free_ai_used: 0, revoked: false, unlimited: false, ...over }];
const oneTrip = (over = {}) => [{ known: true, claimed: true, revoked: false, environment: 'production',
  unlimited: false, allowed: true, reason: null, retry_after: 0, ...over }];
const opts = { meterClass: MeterClass.read, path: '/api/dishes', query: { q: 'biriyani' }, rawBody: '' };
const dbCalls = () => calls.filter(c => c.fn.startsWith('agni_attest')).map(c => c.fn);

test('a cold instance takes the original two-call path and remembers the key', async () => {
  answers.agni_attest_begin = begin();
  answers.agni_attest_gate_class = [{ allowed: true, reason: null, retry_after: 0 }];
  const result = await authenticate(signedRequest(), opts);
  assert.equal(result.ok, true);
  assert.deepEqual(dbCalls(), ['agni_attest_begin', 'agni_attest_gate_class']);
});

test('a warm instance makes ONE database call, carrying the verified counter', async () => {
  _rememberKeyForTests('KEY1', publicKeyPem);
  answers.agni_attest_begin_gate = oneTrip();
  const result = await authenticate(signedRequest({ counter: 12 }), opts);
  assert.equal(result.ok, true);
  assert.deepEqual(dbCalls(), ['agni_attest_begin_gate']);
  const args = calls.find(c => c.fn === 'agni_attest_begin_gate').args;
  assert.equal(args.p_counter, 12);
  assert.equal(args.p_class, 'read');
  assert.equal(args.p_max_age_seconds, 300);
});

test('a signature from another key is refused before the database is touched', async () => {
  _rememberKeyForTests('KEY1', publicKeyPem);
  const result = await authenticate(signedRequest({ key: other.privateKey }), opts);
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
  assert.deepEqual(dbCalls(), []);
});

test('a stale or reused challenge is refused', async () => {
  _rememberKeyForTests('KEY1', publicKeyPem);
  answers.agni_attest_begin_gate = oneTrip({ claimed: false, allowed: false, reason: 'refused' });
  const result = await authenticate(signedRequest(), opts);
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
});

test('a revoked key is refused even though its public key is remembered', async () => {
  _rememberKeyForTests('KEY1', publicKeyPem);
  answers.agni_attest_begin_gate = oneTrip({ revoked: true, allowed: false, reason: 'refused' });
  const result = await authenticate(signedRequest(), opts);
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
});

test('the gate refusing (rate limit) is passed through with its retry time', async () => {
  _rememberKeyForTests('KEY1', publicKeyPem);
  answers.agni_attest_begin_gate = oneTrip({ allowed: false, reason: 'minute', retry_after: 30 });
  const result = await authenticate(signedRequest(), opts);
  assert.equal(result.ok, false);
  assert.equal(result.status, 429);
  assert.equal(result.retryAfter, 30);
});

test('a replayed counter refused by the gate is a 401, as on the old path', async () => {
  _rememberKeyForTests('KEY1', publicKeyPem);
  answers.agni_attest_begin_gate = oneTrip({ allowed: false, reason: 'replay' });
  const result = await authenticate(signedRequest(), opts);
  assert.equal(result.status, 401);
});

test('AI never takes the one-trip path', async () => {
  _rememberKeyForTests('KEY1', publicKeyPem);
  answers.agni_attest_begin = begin();
  answers.agni_attest_gate = [{ allowed: true, reason: null, retry_after: 0 }];
  await authenticate(signedRequest(), { ...opts, meterClass: MeterClass.ai });
  assert.ok(!dbCalls().includes('agni_attest_begin_gate'));
  assert.ok(dbCalls().includes('agni_attest_begin'));
});

// LAST: it switches the fast path off for the rest of this process.
test('a database without the new function falls back to the original path', async () => {
  _rememberKeyForTests('KEY1', publicKeyPem);
  answers.agni_attest_begin_gate = new Error('Could not find the function public.agni_attest_begin_gate');
  answers.agni_attest_begin = begin();
  answers.agni_attest_gate_class = [{ allowed: true, reason: null, retry_after: 0 }];
  const result = await authenticate(signedRequest(), opts);
  assert.equal(result.ok, true);
  assert.deepEqual(dbCalls(), ['agni_attest_begin_gate', 'agni_attest_begin', 'agni_attest_gate_class']);
});
