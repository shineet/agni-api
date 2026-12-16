// The free first week (SHAI 1.4): who may start one, how long it runs, and that it is off unless switched on.
//
//   npm test

import './helpers/no-network.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { welcomeEligible, welcomeFrom, welcomeWindow, WELCOME_DAYS } from '../api/_billing.js';

const from = new Date('2026-12-20T00:00:00Z');
const checked = { devicecheck_checked_at: '2026-12-21T00:00:00Z' };

test('off unless WELCOME_WEEK_FROM is set to a real date', () => {
  const was = process.env.WELCOME_WEEK_FROM;
  delete process.env.WELCOME_WEEK_FROM;
  assert.equal(welcomeFrom(), null);
  process.env.WELCOME_WEEK_FROM = 'not a date';
  assert.equal(welcomeFrom(), null);
  process.env.WELCOME_WEEK_FROM = '2026-12-20';
  assert.equal(welcomeFrom().toISOString(), '2026-12-20T00:00:00.000Z');
  if (was === undefined) delete process.env.WELCOME_WEEK_FROM; else process.env.WELCOME_WEEK_FROM = was;
});

test('the week is exactly seven days', () => {
  assert.equal(WELCOME_DAYS, 7);
  const w = welcomeWindow('2026-12-21T10:00:00Z', new Date('2026-12-28T09:59:59Z'));
  assert.equal(w.endsAt.toISOString(), '2026-12-28T10:00:00.000Z');
  assert.equal(w.active, true);
  assert.equal(welcomeWindow('2026-12-21T10:00:00Z', new Date('2026-12-28T10:00:00Z')).active, false);
  assert.equal(welcomeWindow(null), null);
});

test('an existing install gets a week even after using its free sample', () => {
  assert.equal(welcomeEligible({ from, deviceCheck: true, createdAt: '2026-11-01T00:00:00Z',
    context: { ...checked, free_photo_exhausted: true, free_search_exhausted: true } }), true);
});

test('a new device gets a week when DeviceCheck shows this phone never started one', () => {
  assert.equal(welcomeEligible({ from, deviceCheck: true, createdAt: '2026-12-21T00:00:00Z', context: { ...checked } }), true);
});

test('a reinstall or erased phone whose DeviceCheck bits are both set gets no second week', () => {
  assert.equal(welcomeEligible({ from, deviceCheck: true, createdAt: '2026-12-21T00:00:00Z',
    context: { ...checked, free_photo_exhausted: true, free_search_exhausted: true } }), false);
});

test('never twice, never for a subscriber, never before DeviceCheck, never when off', () => {
  const base = { from, deviceCheck: true, createdAt: '2026-11-01T00:00:00Z', context: { ...checked } };
  assert.equal(welcomeEligible({ ...base, startedAt: '2026-12-21T00:00:00Z' }), false);
  assert.equal(welcomeEligible({ ...base, context: { ...checked, subscription_subject: 'sub:1' } }), false);
  assert.equal(welcomeEligible({ ...base, context: {} }), false);
  assert.equal(welcomeEligible({ ...base, from: null }), false);
  // Without DeviceCheck configured the check is not required.
  assert.equal(welcomeEligible({ ...base, deviceCheck: false, context: {} }), true);
});
