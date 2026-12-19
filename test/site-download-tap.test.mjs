import './helpers/no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { siteTap } from '../api/auth-telemetry.js';

test('a tap from the SHAI site becomes a site count, never legacy traffic', () => {
  const row = siteTap({ site: 'download', where: 'hero', src: 'meta' }, 'https://shaihealth.app');
  assert.deepEqual(row, { p_endpoint: 'site:download', p_auth_path: 'site', p_meter_class: 'hero', p_allowed: true, p_build: 'meta' });
  assert.notEqual(row.p_auth_path, 'legacy');
});

test('www and the vercel host are accepted', () => {
  assert.ok(siteTap({ where: 'bar', src: 'direct' }, 'https://www.shaihealth.app'));
  assert.ok(siteTap({ where: 'bar', src: 'direct' }, 'https://agni-api.vercel.app'));
});

test('other origins are refused', () => {
  for (const o of [undefined, '', 'https://evil.example', 'https://shaihealth.app.evil.example', 'http://shaihealth.app'])
    assert.equal(siteTap({ where: 'hero', src: 'meta' }, o), null);
});

test('unknown values collapse to other, so the table cannot be filled with free text', () => {
  const row = siteTap({ where: '<script>', src: 'x'.repeat(500) }, 'https://shaihealth.app');
  assert.equal(row.p_meter_class, 'other');
  assert.equal(row.p_build, 'other');
});
