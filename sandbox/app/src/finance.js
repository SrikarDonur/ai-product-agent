// Finance end-of-day report. This is the system of record (see docs/business-rules.md, BR-1).
import { config as defaultConfig } from './config.js';
import { localDate } from './time.js';
import { summarize } from './summary.js';

export function isCollected(payment) {
  return payment.status === 'settled' && Boolean(payment.settledAt);
}

export function financeCollections(payments, date, config = defaultConfig) {
  const items = payments.filter(payment => isCollected(payment) && localDate(payment.settledAt, config.businessTimezone) === date);
  return summarize(items);
}
