const UNITS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** "3 minutes ago", "yesterday": how long ago, in the reader's language. */
export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.round((Date.parse(iso) - now) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

// A date without a time is a calendar day, so it is shown in UTC and never slips to the day before.
const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const LOCAL_DAY = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const MOMENT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const CLOCK = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

const parsed = (value: string | number | Date): Date | null => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** "24 Dec 2026": a calendar day stored without a time, such as a date of birth or an expiry. */
export const formatDay = (value: string | number | Date): string => {
  const date = parsed(value);
  return date ? DAY.format(date) : '';
};

/** "24 Dec 2026": the day something happened, in the reader's own time, where the hour does not matter. */
export const formatLocalDay = (value: string | number | Date): string => {
  const date = parsed(value);
  return date ? LOCAL_DAY.format(date) : '';
};

/** "24 Dec 2026, 12:33": when something happened, in the reader's own time and without seconds. */
export const formatMoment = (value: string | number | Date): string => {
  const date = parsed(value);
  return date ? MOMENT.format(date) : '';
};

/** "12:33": the time of day alone, under a heading that already names the day. */
export const formatClock = (value: string | number | Date): string => {
  const date = parsed(value);
  return date ? CLOCK.format(date) : '';
};

/** "Today", "Yesterday" or "24 Dec 2026": the day something happened, in the reader's own time. */
export function dayHeading(value: string | number | Date, now = new Date()): string {
  const date = parsed(value);
  if (!date) return '';
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : LOCAL_DAY.format(date);
}
