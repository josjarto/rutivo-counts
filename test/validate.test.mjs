import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePayload } from '../src/worker.js';

const now = Date.parse('2026-12-14T12:00:00Z');
const good = { v: 1, days: [{ day: '2026-12-13', region: 'madrid', opens: 1, departures: 2, routes: 0, incidents: 1 }] };

test('acepta agregados válidos', () => {
  assert.equal(validatePayload(good, now).length, 1);
});
test('rechaza identificadores y campos extra', () => {
  assert.equal(validatePayload({ ...good, deviceId: 'x' }, now), null);
  assert.equal(validatePayload({ v: 1, days: [{ ...good.days[0], user: 'a' }] }, now), null);
});
test('rechaza días futuros, viejos y conteos absurdos', () => {
  assert.equal(validatePayload({ v: 1, days: [{ ...good.days[0], day: '2026-12-20' }] }, now), null);
  assert.equal(validatePayload({ v: 1, days: [{ ...good.days[0], opens: 999999 }] }, now), null);
  assert.equal(validatePayload({ v: 1, days: [{ ...good.days[0], opens: 1.5 }] }, now), null);
});
