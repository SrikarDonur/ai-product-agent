// Expected behaviour for collections (docs/business-rules.md, BR-1).
// With the seeded bug present, the dashboard tests in this file FAIL. That is intentional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dashboardCollections } from '../src/dashboard.js';
import { financeCollections } from '../src/finance.js';

const payments = JSON.parse(readFileSync(new URL('../data/payments.json', import.meta.url), 'utf8'));
const config = { businessTimezone: 'Asia/Kolkata' };

test('finance report counts settled payments by India date', () => {
  assert.deepEqual(financeCollections(payments, '2026-12-10', config), { totalPaise: 9000000, paymentIds: ['PAY-1001', 'PAY-1002'] });
  assert.deepEqual(financeCollections(payments, '2026-12-11', config), { totalPaise: 6500000, paymentIds: ['PAY-1003', 'PAY-1005'] });
});

test('dashboard matches finance for 2026-12-10', () => {
  assert.deepEqual(dashboardCollections(payments, '2026-12-10', config), financeCollections(payments, '2026-12-10', config));
});

test('dashboard matches finance for 2026-12-11', () => {
  assert.deepEqual(dashboardCollections(payments, '2026-12-11', config), financeCollections(payments, '2026-12-11', config));
});

test('dashboard uses the business timezone at the midnight boundary', () => {
  const sample = [
    { id: 'T-1', settledAt: '2026-12-10T18:29:59.000Z', amountPaise: 100, status: 'settled' }, // 23:59:59 IST on the 10th
    { id: 'T-2', settledAt: '2026-12-10T18:30:00.000Z', amountPaise: 200, status: 'settled' }  // 00:00:00 IST on the 11th
  ];
  assert.deepEqual(dashboardCollections(sample, '2026-12-10', config), { totalPaise: 100, paymentIds: ['T-1'] });
  assert.deepEqual(dashboardCollections(sample, '2026-12-11', config), { totalPaise: 200, paymentIds: ['T-2'] });
});

test('dashboard excludes refunded and pending payments', () => {
  const sample = [
    { id: 'T-3', settledAt: '2026-12-10T06:00:00.000Z', amountPaise: 300, status: 'refunded' },
    { id: 'T-4', settledAt: null, amountPaise: 400, status: 'pending' },
    { id: 'T-5', settledAt: '2026-12-10T07:00:00.000Z', amountPaise: 500, status: 'settled' }
  ];
  assert.deepEqual(dashboardCollections(sample, '2026-12-10', config), { totalPaise: 500, paymentIds: ['T-5'] });
});
