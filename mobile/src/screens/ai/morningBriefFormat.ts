// Number formatting for the Morning Brief screen. Kept free of React Native imports so it can be
// unit-tested. The server stores the profit estimate and its margin as null (no estimate yet), and
// the "vs 7-day average" figures are null (or missing on older briefs) when there is no history.
// Formatting those unconditionally crashed the screen.

/** Money, whole rupees; "—" when there is no figure. */
export function fmt(n: number | null | undefined, cur: string): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${cur}${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

/** Signed change, one decimal; empty when there is no figure. */
export function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '';
  return `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
}

/** Profit margin, one decimal; "not estimated" when the brief has no profit estimate. */
export function marginText(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return 'not estimated';
  return `${n.toFixed(1)}%`;
}
