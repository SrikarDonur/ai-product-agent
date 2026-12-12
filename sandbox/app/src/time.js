// Date helpers that respect a business timezone (for example Asia/Kolkata).

function parts(timestamp, timeZone, options) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone, ...options });
  return Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
}

// Calendar date (YYYY-MM-DD) of a timestamp in the given timezone.
export function localDate(timestamp, timeZone) {
  const p = parts(timestamp, timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${p.year}-${p.month}-${p.day}`;
}

// Wall-clock time (HH:MM, 24-hour) of a timestamp in the given timezone.
export function localTime(timestamp, timeZone) {
  const p = parts(timestamp, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${p.hour}:${p.minute}`;
}
