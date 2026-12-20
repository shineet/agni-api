// SHAI accounts, Sign in with Apple (api/_account.js). No network: Apple's keys and endpoints are stubs, the
// database is a recorded rpc.
//   node --test test/account.test.mjs
import './helpers/no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
  verifyIdentityToken, accountRefusal, deleteAccount, linkAccount, cleanNamePart, clientSecret, siwaConfigured
} from '../api/_account.js';
import { userPlan } from '../api/beta-signups.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'K1', alg: 'RS256', use: 'sig' };
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const AUD = 'com.shinethankappan.agni';
const now = Date.UTC(2026, 11, 20, 12);
const sha = (s) => createHash('sha256').update(s).digest('hex');

function token(claims = {}, { kid = 'K1', alg = 'RS256', key = privateKey } = {}) {
  const t = Math.floor(now / 1000);
  const h = Buffer.from(JSON.stringify({ alg, kid })).toString('base64url');
  const p = Buffer.from(JSON.stringify({ iss: 'https://appleid.apple.com', aud: AUD, exp: t + 600, iat: t, sub: '001234.abcd.0001',
    nonce: sha('raw-nonce'), email: 'Nidhi@Example.com', email_verified: 'true', is_private_email: 'false', ...claims })).toString('base64url');
  return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
}
const verifyWith = (t, extra = {}) => verifyIdentityToken(t, { rawNonce: 'raw-nonce', keys: [jwk], now, audience: AUD, ...extra });

test('a real Apple-shaped token verifies, with its email lower-cased and the flags read', async () => {
  const c = await verifyWith(token());
  assert.deepEqual(c, { sub: '001234.abcd.0001', email: 'nidhi@example.com', emailVerified: true, privateEmail: false });
});

test('every forgery or mismatch is refused', async () => {
  const cases = [
    [token({}, { key: other.privateKey }), 'signature'],
    [token({ iss: 'https://evil.example' }), 'issuer'],
    [token({ aud: 'com.someone.else' }), 'audience'],
    [token({ exp: Math.floor(now / 1000) - 1 }), 'expired'],
    [token({ iat: Math.floor(now / 1000) + 3600 }), 'issued in the future'],
    [token({ nonce: sha('another') }), 'nonce'],
    [token({ sub: '' }), 'subject'],
    [token({}, { kid: 'nope' }), 'unknown key'],
    [token({}, { alg: 'none' }), 'algorithm'],
    ['a.b', 'malformed']
  ];
  for (const [t, why] of cases) await assert.rejects(verifyWith(t), new RegExp(why), why);
  await assert.rejects(verifyIdentityToken(token(), { rawNonce: '', keys: [jwk], now, audience: AUD }), /nonce/);
});

test('an audience given as a list still has to contain SHAI', async () => {
  assert.ok(await verifyWith(token({ aud: ['x', AUD] })));
});

test('name parts are cleaned; nothing else gets through', () => {
  assert.equal(cleanNamePart(' Zoë '), 'Zoë');
  assert.equal(cleanNamePart('<b>Ann</b>'), 'bAnnb');
  assert.equal(cleanNamePart(''), null);
  assert.equal(cleanNamePart('x'.repeat(80)).length, 40);
});

test('accounts are required only from the configured build, only for attested calls, and fail open', async () => {
  const req = (b) => ({ headers: { 'x-agni-build': String(b) } });
  const auth = { path: 'attested', keyId: 'k1' };
  const none = async () => [];
  const one = async () => [{ account_id: 'apl:1' }];
  delete process.env.ACCOUNT_REQUIRED_FROM_BUILD;
  assert.equal(await accountRefusal(req(300), auth, { rpc: none }), null, 'unset: never required');
  process.env.ACCOUNT_REQUIRED_FROM_BUILD = '240';
  assert.equal(await accountRefusal(req(237), auth, { rpc: none }), null, 'older build: never asked');
  assert.equal((await accountRefusal(req(240), auth, { rpc: none }))?.type, 'accountRequired');
  assert.equal(await accountRefusal(req(241), auth, { rpc: one }), null);
  assert.equal(await accountRefusal(req(241), { path: 'legacy' }, { rpc: none }), null);
  assert.equal(await accountRefusal(req(241), auth, { rpc: async () => { throw new Error('function missing'); } }), null, 'db trouble: open');
  const seen = [];
  await accountRefusal(req(245), auth, { rpc: async (n, a) => { seen.push([n, a]); return []; } });
  assert.deepEqual(seen, [['agni_account_for_key', { p_key: 'k1', p_build: '245' }]]);
  delete process.env.ACCOUNT_REQUIRED_FROM_BUILD;
});

function fakeRes() {
  const r = { statusCode: 0, headers: {}, body: null };
  r.setHeader = (k, v) => { r.headers[k] = v; return r; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.send = (b) => { r.body = typeof b === 'string' ? JSON.parse(b) : b; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = (b) => { if (b) r.body = JSON.parse(b); return r; };
  r.writeHead = (c, h) => { r.statusCode = c; Object.assign(r.headers, h || {}); return r; };
  return r;
}

test('a bad token never reaches the database', async () => {
  const calls = [];
  const res = fakeRes();
  await linkAccount({ headers: {} }, res, { path: 'attested', keyId: 'k1' }, { identityToken: token({ aud: 'x' }), rawNonce: 'raw-nonce' },
                    { rpc: async (n) => { calls.push(n); }, keys: [jwk], now });
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error.type, 'signInRefused');
  assert.deepEqual(calls, []);
});

test('a good sign-in links the account with the cleaned name and the token\'s email', async () => {
  const calls = [];
  const res = fakeRes();
  await linkAccount({ headers: { 'x-agni-build': '240' } }, res, { path: 'attested', keyId: 'k1' },
    { identityToken: token(), rawNonce: 'raw-nonce', givenName: 'Nidhi<', familyName: ' T ', installId: 'abc', authorizationCode: 'c' },
    { keys: [jwk], now, resolve: async () => ({}), rpc: async (n, a) => { calls.push([n, a]); return [{ given_name: 'Nidhi', family_name: 'T', email: a.p_email, email_private: false, created: true }]; } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.account, { name: 'Nidhi T', email: 'nidhi@example.com', privateEmail: false, created: true });
  assert.deepEqual(calls[0], ['agni_account_link', { p_sub: '001234.abcd.0001', p_given: 'Nidhi', p_family: 'T', p_email: 'nidhi@example.com',
    p_private: false, p_verified: true, p_key: 'k1', p_build: '240', p_refresh: null }]);
});

test('no key, no sign-in', async () => {
  const res = fakeRes();
  await linkAccount({ headers: {} }, res, { path: 'legacy' }, {}, { rpc: async () => {}, keys: [jwk] });
  assert.equal(res.statusCode, 403);
});

test('deleting: the account row goes, and the token is revoked only when the key is configured', async () => {
  delete process.env.APPLE_SIWA_KEY_ID;
  assert.equal(siwaConfigured(), false);
  assert.deepEqual(await deleteAccount('k1', { rpc: async () => [] }), { account: 0, revoked: null });
  assert.deepEqual(await deleteAccount('k1', { rpc: async () => [{ account_id: 'apl:1', refresh_token: 'r' }] }), { account: 1, revoked: null });
  assert.equal((await deleteAccount('k1', { rpc: async () => { throw new Error('x'); } })).failed, true);

  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  Object.assign(process.env, { APPLE_SIWA_KEY_ID: 'ABC123', APPLE_TEAM_ID: 'B2WG3MN7S3',
    APPLE_SIWA_PRIVATE_KEY: ec.privateKey.export({ format: 'pem', type: 'pkcs8' }) });
  const posted = [];
  const fetchImpl = async (url, opt) => { posted.push([url, Object.fromEntries(opt.body)]); return { ok: true, json: async () => ({}) }; };
  assert.deepEqual(await deleteAccount('k1', { rpc: async () => [{ account_id: 'apl:1', refresh_token: 'r-token' }], fetchImpl }), { account: 1, revoked: true });
  assert.equal(posted[0][0], 'https://appleid.apple.com/auth/revoke');
  assert.equal(posted[0][1].token, 'r-token');
  assert.equal(posted[0][1].token_type_hint, 'refresh_token');
  assert.equal(posted[0][1].client_id, AUD);
  const failing = async () => ({ ok: false, status: 400 });
  assert.deepEqual(await deleteAccount('k1', { rpc: async () => [{ account_id: 'apl:1', refresh_token: 'r' }], fetchImpl: failing }), { account: 1, revoked: false });

  // The client secret is an ES256 JWT Apple can check: header kid, team as issuer, SHAI as subject, 5 minutes.
  const [h, p, s] = clientSecret({ now }).split('.');
  const head = JSON.parse(Buffer.from(h, 'base64url')), body = JSON.parse(Buffer.from(p, 'base64url'));
  assert.deepEqual(head, { alg: 'ES256', kid: 'ABC123' });
  assert.equal(body.iss, 'B2WG3MN7S3'); assert.equal(body.sub, AUD); assert.equal(body.aud, 'https://appleid.apple.com');
  assert.equal(body.exp - body.iat, 300);
  assert.equal(Buffer.from(s, 'base64url').length, 64, 'raw r||s, not DER');
  for (const k of ['APPLE_SIWA_KEY_ID', 'APPLE_TEAM_ID', 'APPLE_SIWA_PRIVATE_KEY']) delete process.env[k];
});

test('the Users table names each plan', () => {
  const at = new Date(Date.UTC(2026, 11, 20));
  assert.equal(userPlan({}, at), 'Free');
  assert.equal(userPlan({ welcome_started_at: '2026-12-18T00:00:00Z' }, at), 'Free week');
  assert.equal(userPlan({ welcome_started_at: '2026-12-01T00:00:00Z' }, at), 'Free (week over)');
  assert.equal(userPlan({ expires_date: '2027-01-20', product_id: 'agni.pro.monthly' }, at), 'Pro');
  assert.equal(userPlan({ expires_date: '2027-12-20', product_id: 'agni.pro.yearly' }, at), 'Pro yearly');
  assert.equal(userPlan({ expires_date: '2027-01-20', is_trial: true, environment: 'Sandbox' }, at), 'Apple free trial (TestFlight)');
  assert.equal(userPlan({ expires_date: '2027-01-20', revocation_date: '2026-12-19', welcome_started_at: '2026-12-01' }, at), 'Free (week over)');
});
