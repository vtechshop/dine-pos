// AI hour buckets from the server (peakHour, hourlyRevenue[], topPeakHours, topBusyHours) are UTC
// hours. IST is UTC+5:30 (no daylight saving), so each bucket starts at :30 IST. Shown in IST
// whatever the phone's own time zone is. (Kitchen speed hours already come from the server in IST.)
// Plain TypeScript, no React Native imports: tested from backend/test/regression/mobileAiHoursIst.test.ts.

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

/**
 * Hourly chart buckets in IST order for a window of IST start hours (inclusive), e.g. 10–23 gives
 * the 10:30 AM … 11:30 PM buckets. `label` is the IST start hour on a 12-hour clock ("3" for 3:30 PM).
 */
export function istHourlyBuckets(values: number[], fromIstHour: number, toIstHour: number):
  Array<{ utcHour: number; value: number; label: string }> {
  return values
    .map((value, utcHour) => ({ utcHour, value, ist: utcHourIstMinutes(utcHour) }))
    .filter(b => Math.floor(b.ist / 60) >= fromIstHour && Math.floor(b.ist / 60) <= toIstHour)
    .sort((a, b) => a.ist - b.ist)
    .map(b => ({ utcHour: b.utcHour, value: b.value, label: String(Math.floor(b.ist / 60) % 12 || 12) }));
}
