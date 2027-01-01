import './helpers/no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { feedTokenOK, feedUsers } from '../api/_userfeed.js';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(body, key = privateKey, alg = 'ES256') {
  const h = b64({ alg, typ: 'JWT' }), b = b64(body);
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${b}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `Bearer ${h}.${b}.${sig}`;
}
const now = 1_800_000_000_000, t = now / 1000;

test('accepts a fresh token from the key', () => assert.equal(feedTokenOK(jwt({ aud: 'shai-user-feed', iat: t, exp: t + 120 }), { now, key: pub }), true));
test('refuses another key', () => {
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  assert.equal(feedTokenOK(jwt({ aud: 'shai-user-feed', iat: t, exp: t + 120 }, other), { now, key: pub }), false);
});
test('refuses expired, long-lived, wrong audience, missing', () => {
  assert.equal(feedTokenOK(jwt({ aud: 'shai-user-feed', iat: t - 400, exp: t - 100 }), { now, key: pub }), false);
  assert.equal(feedTokenOK(jwt({ aud: 'shai-user-feed', iat: t, exp: t + 3600 }), { now, key: pub }), false);
  assert.equal(feedTokenOK(jwt({ aud: 'other', iat: t, exp: t + 120 }), { now, key: pub }), false);
  assert.equal(feedTokenOK('', { now, key: pub }), false);
  assert.equal(feedTokenOK('Bearer a.b.c', { now, key: pub }), false);
});
test('the real public key parses', () => assert.equal(feedTokenOK(jwt({ aud: 'shai-user-feed', iat: t, exp: t + 60 }), { now }), false));
test('minimal list: no email, hashed id, short name', () => {
  const [u] = feedUsers([{ account_id: 'apple.123', given_name: 'Priya', family_name: 'Sharma', email: 'p@x.com', created_at: '2027-01-01' }], () => 'Free week');
  assert.deepEqual(Object.keys(u).sort(), ['id', 'joined', 'name', 'plan']);
  assert.equal(u.name, 'Priya S.'); assert.equal(u.id.length, 16); assert.ok(!JSON.stringify(u).includes('apple.123'));
});
