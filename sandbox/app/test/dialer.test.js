// The dialer is CORRECT: these tests pass. Scenario 3 relies on this (the 19:00 cut-off is intended behaviour).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canPlaceCall } from '../src/dialer.js';

const config = { businessTimezone: 'Asia/Kolkata', callingWindow: { start: '08:00', end: '19:00' } };

test('calls are allowed inside the window and blocked outside it', () => {
  assert.equal(canPlaceCall('2026-12-10T02:29:00.000Z', config).allowed, false); // 07:59 IST
  assert.equal(canPlaceCall('2026-12-10T02:30:00.000Z', config).allowed, true);  // 08:00 IST
  assert.equal(canPlaceCall('2026-12-10T13:29:00.000Z', config).allowed, true);  // 18:59 IST
  const blocked = canPlaceCall('2026-12-10T13:30:00.000Z', config);              // 19:00 IST
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'outside_calling_window');
  assert.equal(blocked.localTime, '19:00');
});

test('the window comes from configuration, not code', () => {
  const later = { ...config, callingWindow: { start: '08:00', end: '21:00' } };
  assert.equal(canPlaceCall('2026-12-10T13:30:00.000Z', later).allowed, true);
});
