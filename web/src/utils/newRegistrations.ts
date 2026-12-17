/** How long a registration counts as "new" on the Super Admin dashboard. */
export const NEW_REGISTRATION_DAYS = 7;

/**
 * Hotels that registered within the last `days` days, newest first.
 * Rows with a missing or unreadable date are left out.
 */
export function pickNewRegistrations<T extends { createdAt: string }>(
  hotels: readonly T[],
  now: number = Date.now(),
  days: number = NEW_REGISTRATION_DAYS,
): T[] {
  const since = now - days * 86_400_000;
  return hotels
    .map(h => ({ h, t: new Date(h.createdAt).getTime() }))
    .filter(({ t }) => Number.isFinite(t) && t >= since)
    .sort((a, b) => b.t - a.t)
    .map(({ h }) => h);
}
