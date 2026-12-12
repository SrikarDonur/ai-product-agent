// Adapter used by the Casework server (/sandbox page and API) and by the agent's report tool.
// It runs the sandbox app's own code, so the page shows exactly what the buggy dashboard computes.
import { readFileSync } from 'node:fs';
import { config } from './app/src/config.js';
import { dashboardCollections } from './app/src/dashboard.js';
import { financeCollections } from './app/src/finance.js';
import { localDate } from './app/src/time.js';

export const payments = Object.freeze(JSON.parse(readFileSync(new URL('./app/data/payments.json', import.meta.url), 'utf8')));

export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function getCollectionsReport(date) {
  if (!isValidDate(date)) throw new RangeError('Date must be a valid YYYY-MM-DD date');
  return {
    date,
    dashboard: dashboardCollections(payments, date, config),
    finance: financeCollections(payments, date, config),
    payments: payments.map(payment => ({ ...payment, localDate: payment.settledAt ? localDate(payment.settledAt, config.businessTimezone) : null }))
  };
}
