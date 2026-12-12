// Checks the sandbox SETUP is intact: the seeded bug reproduces, its own test suite fails for the
// right reasons, the dialer passes, and the investigation DB is read-only.
// These tests document the known bug. They are not correctness tests for the dashboard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getCollectionsReport, isValidDate } from '../sandbox/collections.js';
import { openSandboxDb } from '../sandbox/db.js';

test('seeded bug reproduces: dashboard and finance differ for 2026-12-10', () => {
  const report = getCollectionsReport('2026-12-10');
  assert.equal(report.dashboard.totalPaise, 10300000);
  assert.deepEqual(report.dashboard.paymentIds, ['PAY-1002', 'PAY-1003', 'PAY-1006']);
  assert.equal(report.finance.totalPaise, 9000000);
  assert.deepEqual(report.finance.paymentIds, ['PAY-1001', 'PAY-1002']);
  assert.equal(report.payments.find(p => p.id === 'PAY-1003').localDate, '2026-12-11');
  assert.equal(report.payments.find(p => p.id === 'PAY-1004').localDate, null);
});

test('report validates dates and handles dates without payments', () => {
  assert.equal(isValidDate('2026-02-29'), false);
  assert.equal(isValidDate('2026-12-10'), true);
  assert.throws(() => getCollectionsReport('not-a-date'), RangeError);
  assert.equal(getCollectionsReport('2026-01-01').dashboard.totalPaise, 0);
});

test('sandbox app suite fails on the dashboard tests and passes the dialer tests', () => {
  // Minimal environment: an inherited NODE_TEST_CONTEXT would make the child report to this runner
  // instead of exiting non-zero. Step 2's run_tests tool uses the same stripped environment.
  const cwd = fileURLToPath(new URL('../sandbox/app/', import.meta.url));
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/collections.test.js', 'test/dialer.test.js'], { cwd, encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  assert.notEqual(run.status, 0, 'the seeded bug should make the sandbox suite fail');
  const out = run.stdout;
  assert.match(out, /not ok \d+ - dashboard matches finance for 2026-12-10/);
  assert.match(out, /not ok \d+ - dashboard excludes refunded and pending payments/);
  assert.match(out, /^ok \d+ - finance report counts settled payments by India date/m);
  assert.match(out, /^ok \d+ - calls are allowed inside the window and blocked outside it/m);
});

test('investigation DB answers SELECTs and SQLite refuses writes', () => {
  const db = openSandboxDb();
  const row = db.prepare("SELECT SUM(amount_paise) AS total FROM payments WHERE status = 'settled'").get();
  assert.equal(row.total, 15500000);
  assert.equal(db.prepare("SELECT value FROM config WHERE key = 'calling_window_end'").get().value, '19:00');
  assert.throws(() => db.exec("UPDATE config SET value = '21:00' WHERE key = 'calling_window_end'"), /readonly|read-only|query_only/i);
  assert.throws(() => db.exec('DROP TABLE payments'), /readonly|read-only|query_only/i);
  db.close();
});
