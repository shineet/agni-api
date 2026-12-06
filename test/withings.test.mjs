import './helpers/no-network.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  readingsFrom, seal, open, validateWithings, authorizeURL, appReturn, sign, withingsCallback, WITHINGS
} from '../api/_withings.js';

const key = randomBytes(32);

test('withings: tokens are sealed, opened, and tamper-proof', () => {
  const s = seal('access-token-123', key);
  assert.ok(s.startsWith('v1.'));
  assert.ok(!s.includes('access-token-123'));
  assert.equal(open(s, key), 'access-token-123');
  assert.notEqual(seal('same', key), seal('same', key), 'a fresh iv each time');
  const parts = s.split('.'); parts[3] = Buffer.from('forged').toString('base64url');
  assert.throws(() => open(parts.join('.'), key));
  assert.throws(() => open(s, randomBytes(32)), 'another key cannot open it');
  assert.throws(() => seal('x', null));
});

test('withings: measure groups become blood pressure readings', () => {
  const groups = [
    { grpid: 1, date: 1764900000, category: 1, measures: [
      { type: 10, value: 128, unit: 0 }, { type: 9, value: 82, unit: 0 }, { type: 11, value: 64, unit: 0 }] },
    // scaled values: 1270 * 10^-1
    { grpid: 2, date: 1764990000, category: 1, measures: [
      { type: 10, value: 1270, unit: -1 }, { type: 9, value: 805, unit: -1 }] },
    // a weight group, no pressures: not a reading
    { grpid: 3, date: 1764995000, category: 1, measures: [{ type: 1, value: 80000, unit: -3 }] },
    // a goal, not a measurement
    { grpid: 4, date: 1764996000, category: 2, measures: [{ type: 10, value: 120, unit: 0 }, { type: 9, value: 80, unit: 0 }] },
    // nonsense values
    { grpid: 5, date: 1764997000, category: 1, measures: [{ type: 10, value: 5, unit: 0 }, { type: 9, value: 2, unit: 0 }] },
    // only systolic
    { grpid: 6, date: 1764998000, category: 1, measures: [{ type: 10, value: 130, unit: 0 }] },
    // the same group twice (paging overlap)
    { grpid: 1, date: 1764900000, category: 1, measures: [
      { type: 10, value: 128, unit: 0 }, { type: 9, value: 82, unit: 0 }, { type: 11, value: 64, unit: 0 }] },
  ];
  const r = readingsFrom(groups);
  assert.deepEqual(r, [
    { id: '2', at: 1764990000, sys: 127, dia: 81 },
    { id: '1', at: 1764900000, sys: 128, dia: 82, pulse: 64 },
  ]);
  assert.deepEqual(readingsFrom(null), []);
  assert.deepEqual(readingsFrom([{ grpid: 9 }]), []);
});

test('withings: requests are checked', () => {
  for (const a of ['start', 'status', 'disconnect']) assert.equal(validateWithings(a, {}), null);
  assert.equal(validateWithings('readings', {}), null);
  assert.equal(validateWithings('readings', { since: 1764900000 }), null);
  assert.ok(validateWithings('readings', { since: 'yesterday' }));
  assert.ok(validateWithings('readings', { since: -1 }));
  assert.ok(validateWithings('steal', {}));
});

test('withings: the sign-in address carries the scope, return address and state', () => {
  process.env.WITHINGS_CLIENT_ID = 'cid';
  const u = new URL(authorizeURL('st8'));
  assert.equal(u.origin + u.pathname, WITHINGS.authorize);
  assert.equal(u.searchParams.get('scope'), 'user.metrics');
  assert.equal(u.searchParams.get('state'), 'st8');
  assert.equal(u.searchParams.get('client_id'), 'cid');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://agni-api.vercel.app/api/withings-callback');
  assert.equal(appReturn('ok'), 'shai-withings://done?result=ok');
});

test('withings: signature is HMAC-SHA256 over comma-joined values', () => {
  // echo -n "requesttoken,cid,nonce1" | openssl dgst -sha256 -hmac secret
  assert.equal(sign(['requesttoken', 'cid', 'nonce1'], 'secret'),
    '810cb904b2fd37c8de5b1850338a1e5b4f8b10296ec21d40589a502637db3b0d');
  assert.match(sign(['a', 'b'], 's'), /^[0-9a-f]{64}$/);
  assert.notEqual(sign(['a', 'b'], 's'), sign(['a', 'b'], 't'));
});

function fakeRes() {
  return { statusCode: 0, headers: {}, ended: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end() { this.ended = true; } };
}

test('withings: the callback without a state goes back to the app as failed, HEAD answers 200', async () => {
  let res = fakeRes();
  await withingsCallback({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, 'shai-withings://done?result=failed');
  res = fakeRes();
  await withingsCallback({ method: 'HEAD', query: {} }, res);
  assert.equal(res.statusCode, 200);
});

test('withings: wired into quota, the rewrites and deletion; migration is locked down', () => {
  const quota = readFileSync(new URL('../api/quota.js', import.meta.url), 'utf8');
  assert.match(quota, /op === 'withings'\) return withingsHandler/);
  assert.match(quota, /op === 'withings-callback'\) return withingsCallback/);
  const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const dest = Object.fromEntries(v.rewrites.map(r => [r.source, r.destination]));
  assert.equal(dest['/api/withings'], '/api/quota?op=withings');
  assert.equal(dest['/api/withings-callback'], '/api/quota?op=withings-callback');
  assert.match(readFileSync(new URL('../api/_deletion.js', import.meta.url), 'utf8'), /agni_withings_forget/);
  const sql = readFileSync(new URL('../migrations/2026-12-05-withings.sql', import.meta.url), 'utf8');
  for (const t of ['agni_withings_links', 'agni_withings_states'])
    assert.match(sql, new RegExp(`alter table ${t} enable row level security`));
  const fns = [...sql.matchAll(/create or replace function (\w+)/g)].map(m => m[1]);
  assert.equal(fns.length, 5);
  for (const f of fns) assert.ok(f.startsWith('agni_'), `${f} is covered by schema-lockdown.sql (agni*)`);
  assert.ok(!/reading|measure/i.test(sql.replace(/--.*$/gm, '')), 'no readings are stored');
});
