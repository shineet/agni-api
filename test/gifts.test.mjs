// Gift codes (schema-gifts.sql): which offer-code redemptions are recorded, and what a first name may be.
//   node --test test/gifts.test.mjs
import './helpers/no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isGift, recordGift } from '../api/_storekit.js';
import { cleanName } from '../api/quota.js';

test('only an offer-code transaction (offerType 3) is a gift', () => {
  assert.equal(isGift({ offerType: 3 }), true);
  assert.equal(isGift({ offerType: '3' }), true);
  for (const t of [1, 2, undefined, null]) assert.equal(isGift({ offerType: t }), false);
});

test('a gift is recorded with its offer and date; anything else is not; a database error never throws', async () => {
  const calls = [];
  const rpc = async (name, args) => { calls.push([name, args]); };
  assert.equal(await recordGift(rpc, { offerType: 3, originalTransactionId: '77', environment: 'Production', offerIdentifier: 'Tester thank-you 6 months', productId: 'p', purchaseDate: Date.UTC(2026, 11, 3) }), true);
  assert.deepEqual(calls[0], ['agni_gift_seen', { p_subject: 'sub:77', p_environment: 'Production', p_offer: 'Tester thank-you 6 months', p_product: 'p', p_redeemed: '2026-12-03T00:00:00.000Z' }]);
  assert.equal(await recordGift(rpc, { offerType: 1, originalTransactionId: '78' }), false);
  assert.equal(calls.length, 1);
  assert.equal(await recordGift(async () => { throw new Error('db down'); }, { offerType: 3, originalTransactionId: '79' }), false);
});

test('a first name: letters, spaces, apostrophes and hyphens, 40 at most; nothing else gets through', () => {
  assert.equal(cleanName('  Nidhi '), 'Nidhi');
  assert.equal(cleanName("Mary-Jane O'Neil"), "Mary-Jane O'Neil");
  assert.equal(cleanName('Zoë'), 'Zoë');
  assert.equal(cleanName('<script>alert(1)</script>'), 'scriptalertscript');
  assert.equal(cleanName('a@b.com'), 'ab.com');
  assert.equal(cleanName('x'.repeat(60)).length, 40);
  assert.equal(cleanName('123'), null);
  assert.equal(cleanName(''), null);
});
