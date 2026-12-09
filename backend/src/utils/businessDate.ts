// ─── Business Date Utility ────────────────────────────────────────────────────
// All revenue aggregation uses the hotel's LOCAL business date, not UTC.
// Business day boundary: midnight in the hotel's configured timezone.
// IST (+5:30) default means the business day resets at 18:30 UTC, not 00:00 UTC.
//
// HOW IT WORKS:
//   UTC timestamp → shift by timezone offset → extract YYYY-MM-DD
//   All MongoDB timestamps remain stored as UTC; only date BUCKETING uses local tz.

const TZ_OFFSETS_MINUTES: Record<string, number> = {
  'Asia/Kolkata':      330,   // +5:30
  'Asia/Dubai':        240,   // +4:00
  'America/New_York': -300,   // -5:00 (EST; DST not handled — extend if needed)
  'Europe/London':       0,   // GMT
  'UTC':                 0,
};

const DEFAULT_TZ = 'Asia/Kolkata';

function tzOffsetMinutes(timezone: string): number {
  if (TZ_OFFSETS_MINUTES[timezone] !== undefined) {
    return TZ_OFFSETS_MINUTES[timezone];
  }
  // Try to parse "UTC+HH:MM" / "UTC-HH:MM" as a fallback
  const m = timezone.match(/^UTC([+-])(\d{1,2}):(\d{2})$/);
  if (m) {
    const sign = m[1] === '+' ? 1 : -1;
    return sign * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
  }
  return TZ_OFFSETS_MINUTES[DEFAULT_TZ];
}

/**
 * Convert a UTC Date to a "YYYY-MM-DD" business date in the given timezone.
 * e.g. businessDate(new Date('2024-08-17T20:00:00Z'), 'Asia/Kolkata')
 *      → '2024-08-18' (because 20:00 UTC = 01:30 IST next day)
 */
export function toBusinessDate(utcDate: Date, timezone: string = DEFAULT_TZ): string {
  const offsetMs = tzOffsetMinutes(timezone) * 60_000;
  const localMs  = utcDate.getTime() + offsetMs;
  const local    = new Date(localMs);
  const yy = local.getUTCFullYear();
  const mm = String(local.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(local.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Today's business date in the given timezone.
 */
export function todayBusinessDate(timezone: string = DEFAULT_TZ): string {
  return toBusinessDate(new Date(), timezone);
}

/**
 * Yesterday's business date in the given timezone.
 */
export function yesterdayBusinessDate(timezone: string = DEFAULT_TZ): string {
  return toBusinessDate(new Date(Date.now() - 86_400_000), timezone);
}

/**
 * The UTC start of a business day (midnight local → UTC).
 * e.g. '2024-08-17' in IST starts at 2024-08-16T18:30:00Z
 */
export function startOfBusinessDay(dateStr: string, timezone: string = DEFAULT_TZ): Date {
  const offsetMs = tzOffsetMinutes(timezone) * 60_000;
  const localMidnightMs = new Date(`${dateStr}T00:00:00.000Z`).getTime();
  return new Date(localMidnightMs - offsetMs);
}

/**
 * The UTC end of a business day (23:59:59.999 local → UTC).
 */
export function endOfBusinessDay(dateStr: string, timezone: string = DEFAULT_TZ): Date {
  const offsetMs = tzOffsetMinutes(timezone) * 60_000;
  const localEndMs = new Date(`${dateStr}T23:59:59.999Z`).getTime();
  return new Date(localEndMs - offsetMs);
}

// ─── Day and month boundaries for routes (P4-RPT-11) ──────────────────────────
// Route code used to take "start of today" or "end of the 'to' date" from the server's own clock
// (setHours(0,0,0,0), new Date(year, month, 1)). On a server running in UTC that makes the hotel's
// day run 05:30 → 05:30 IST. These helpers give the hotel's business day instead; on a machine set to
// IST they return exactly what the old code returned.

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** UTC start and end of the hotel's current business day. */
export function todayRange(timezone: string = DEFAULT_TZ, now: Date = new Date()): { start: Date; end: Date } {
  const d = toBusinessDate(now, timezone);
  return { start: startOfBusinessDay(d, timezone), end: endOfBusinessDay(d, timezone) };
}

/**
 * UTC start of the business day a request value falls in. "YYYY-MM-DD" means that day in the hotel's
 * time zone; any other date string (or Date) means the business day that instant falls in.
 * Unparseable input gives an Invalid Date, as `new Date(input)` did before.
 */
export function dayStartOf(input: string | Date, timezone: string = DEFAULT_TZ): Date {
  if (typeof input === 'string' && YMD_RE.test(input.trim())) return startOfBusinessDay(input.trim(), timezone);
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return new Date(NaN);
  return startOfBusinessDay(toBusinessDate(d, timezone), timezone);
}

/** UTC end (23:59:59.999 local) of the business day a request value falls in. See dayStartOf. */
export function dayEndOf(input: string | Date, timezone: string = DEFAULT_TZ): Date {
  if (typeof input === 'string' && YMD_RE.test(input.trim())) return endOfBusinessDay(input.trim(), timezone);
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return new Date(NaN);
  return endOfBusinessDay(toBusinessDate(d, timezone), timezone);
}

/**
 * UTC start of the 1st of the hotel's current month, shifted by `monthOffset` months
 * (e.g. -12 → the same month last year).
 */
export function startOfBusinessMonth(timezone: string = DEFAULT_TZ, monthOffset = 0, now: Date = new Date()): Date {
  const [y, m] = toBusinessDate(now, timezone).split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + monthOffset, 1));
  return startOfBusinessDay(first.toISOString().slice(0, 10), timezone);
}

/**
 * "YYYYMMDD" of the hotel's business day, for date-stamped numbers (ORD-20261202-001). The old code
 * used the UTC date, so bills between 00:00 and 05:30 IST carried the previous day's date and the
 * daily count restarted at 05:30 IST.
 */
export function businessDayStamp(now: Date = new Date(), timezone: string = DEFAULT_TZ): string {
  return toBusinessDate(now, timezone).replace(/-/g, '');
}

/** "YYYY-MM-DD" of the hotel's day `days` days before `now` (e.g. 7 → a week ago). */
export function businessDateDaysAgo(days: number, timezone: string = DEFAULT_TZ, now: Date = new Date()): string {
  return toBusinessDate(new Date(now.getTime() - days * 86_400_000), timezone);
}

/** "MM" of the hotel's current month (birthday / anniversary month segments). */
export function businessMonth(timezone: string = DEFAULT_TZ, now: Date = new Date()): string {
  return toBusinessDate(now, timezone).slice(5, 7);
}

/** "MM-DD" of the hotel's next `count` days, starting today (upcoming birthdays / anniversaries). */
export function nextBusinessMonthDays(count = 7, timezone: string = DEFAULT_TZ, now: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(toBusinessDate(new Date(now.getTime() + i * 86_400_000), timezone).slice(5));
  return out;
}

/**
 * Convert a UTC hour (0-23) to local hour display string for a timezone.
 */
export function utcHourToLocalDisplay(utcHour: number, timezone: string = DEFAULT_TZ): string {
  const offsetMinutes = tzOffsetMinutes(timezone);
  const localHour     = ((utcHour * 60 + offsetMinutes) / 60) % 24;
  const h             = Math.floor(((localHour % 24) + 24) % 24);
  const ampm          = h >= 12 ? 'PM' : 'AM';
  const display       = h % 12 === 0 ? 12 : h % 12;
  return `${display}:00 ${ampm}`;
}

/**
 * Exact local clock time at which a stored UTC hour bucket starts, e.g. UTC 10 → "3:30 PM" in IST.
 * (HourlyMetrics / DailySnapshot hours are UTC hours; IST is UTC+5:30, so a bucket starts at :30.)
 */
export function utcHourToLocalTime(utcHour: number, timezone: string = DEFAULT_TZ): string {
  const mins = ((((utcHour * 60 + tzOffsetMinutes(timezone)) % 1440) + 1440) % 1440);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** A stored UTC hour bucket as a local time range, e.g. UTC 10 → "3:30 PM–4:30 PM IST". */
export function utcHourRangeLabel(utcHour: number, timezone: string = DEFAULT_TZ): string {
  const tzName = timezone === 'Asia/Kolkata' ? 'IST' : timezone;
  return `${utcHourToLocalTime(utcHour, timezone)}–${utcHourToLocalTime(utcHour + 1, timezone)} ${tzName}`;
}

export { DEFAULT_TZ };
