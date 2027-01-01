// New-user alerts for Shine (2027-01-01, Shine: "yes add the new user alert").
//
//   GET /api/beta-signups?feed=users   Authorization: Bearer <ES256 JWT>
//   200 { ok, users: [{ id, name, joined, plan }] }
//
// Who may call: only Shine's Desk on the Mac mini. It signs a short JWT with a P-256 key that never left the mini
// (shine-desk/.shai-feed.p8); this server holds only the PUBLIC half, below, so nothing secret is in this public repo
// or in Vercel. The token must say aud "shai-user-feed" and live at most 5 minutes.
// What it gives: first name (and last initial), when they joined, their plan. No email, no Apple id: the id is a hash.

import crypto from 'node:crypto';

export const FEED_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE5z2xB8EyoTs6kD12ZAdTVSnDKOav
/ag/o1QFp2KK192gTftE12hElLpLqHTAq4EbVxIZpTq4OodegV74hQ0J8w==
-----END PUBLIC KEY-----`;

const unb64 = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** True when the bearer token is a fresh ES256 JWT for this feed signed by the Desk's key. */
export function feedTokenOK(header, { now = Date.now(), key = FEED_PUBLIC_KEY } = {}) {
  const m = /^Bearer\s+([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(String(header || ''));
  if (!m) return false;
  try {
    const head = JSON.parse(unb64(m[1]).toString('utf8')), body = JSON.parse(unb64(m[2]).toString('utf8'));
    if (head.alg !== 'ES256') return false;
    const ok = crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, unb64(m[3]));
    if (!ok) return false;
    const t = Math.floor(now / 1000);
    return body.aud === 'shai-user-feed' && Number.isFinite(body.exp) && Number.isFinite(body.iat)
      && body.exp > t && body.iat <= t + 60 && body.exp - body.iat <= 300;
  } catch { return false; }
}

/** The minimal list: hashed id, short name, joined, plan. */
export function feedUsers(users, planOf) {
  return users.map((u) => {
    const first = String(u.given_name || '').trim(), last = String(u.family_name || '').trim();
    return {
      id: crypto.createHash('sha256').update('shai-feed:' + u.account_id).digest('hex').slice(0, 16),
      name: first ? (last ? `${first} ${last[0]}.` : first) : null,
      joined: u.created_at || null,
      plan: planOf(u),
    };
  });
}
