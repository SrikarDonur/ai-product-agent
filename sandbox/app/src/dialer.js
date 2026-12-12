// Outbound dialer guard. The calling window is a Compliance-owned setting (docs/business-rules.md, BR-2).
import { config as defaultConfig } from './config.js';
import { localTime } from './time.js';

// Window start is inclusive and end is exclusive: with 08:00-19:00, 18:59 is allowed and 19:00 is blocked.
export function canPlaceCall(attemptedAt, config = defaultConfig) {
  const { start, end } = config.callingWindow;
  const time = localTime(attemptedAt, config.businessTimezone);
  const allowed = time >= start && time < end;
  return { allowed, localTime: time, window: `${start}-${end}`, reason: allowed ? null : 'outside_calling_window' };
}
