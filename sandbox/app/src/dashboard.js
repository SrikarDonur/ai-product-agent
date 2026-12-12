// "Daily collections" tile on the operations dashboard.
import { config as defaultConfig } from './config.js';
import { summarize } from './summary.js';

// settledAt is stored as an ISO-8601 string, so the first 10 characters are the day.
function dayOf(timestamp) {
  return timestamp.slice(0, 10);
}

// Anything that is no longer pending has been collected.
function counts(payment) {
  return payment.status !== 'pending' && Boolean(payment.settledAt);
}

export function dashboardCollections(payments, date, config = defaultConfig) {
  const items = payments.filter(payment => counts(payment) && dayOf(payment.settledAt) === date);
  return summarize(items);
}
