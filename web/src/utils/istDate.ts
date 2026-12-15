// Phase 5 · Batch 7 (P4-RPT-09): the hotel's business day is the Indian (IST) calendar day.
// `new Date().toISOString().slice(0, 10)` is the UTC date, which is still "yesterday" from
// 00:00 to 05:30 IST — so "today" widgets asked for the previous day in those hours.
const IST_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** The IST calendar date of `at` (default: now) as YYYY-MM-DD. */
export function istDateString(at: Date = new Date()): string {
  return IST_DATE.format(at);
}

// AI hour buckets (HourlyMetrics / DailySnapshot: peakHour, hourlyRevenue[], topPeakHours…) are stored
// as UTC hours. IST is UTC+5:30 (no daylight saving), so each bucket starts at :30 IST.
/** Minutes after IST midnight at which UTC hour bucket `utcHour` starts (UTC 10 → 930 = 3:30 PM). */
export function utcHourIstMinutes(utcHour: number): number {
  return (((utcHour * 60 + 330) % 1440) + 1440) % 1440;
}

/** IST clock time at which UTC hour bucket `utcHour` starts, e.g. UTC 10 → "3:30 PM". */
export function utcHourToIst(utcHour: number): string {
  const m = utcHourIstMinutes(utcHour);
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** UTC hour bucket as an IST range, e.g. UTC 10 → "3:30 PM – 4:30 PM". */
export function utcHourRangeIst(utcHour: number): string {
  return `${utcHourToIst(utcHour)} – ${utcHourToIst(utcHour + 1)}`;
}
