/**
 * Theme colours as hex, for places that need a literal colour string (chart libraries,
 * canvas, QR). Keep in step with the CSS variables in src/index.css.
 */
export const PALETTE = {
  espresso: '#C2410C',
  coffee:   '#292017',
  mocha:    '#D97706',
  ivory:    '#FCF6EC',
  beige:    '#FBEBD3',
  page:     '#FAF8F2',
  card:     '#FFFFFF',
  ink:      '#1E1510',
  muted:    '#78716C',
  border:   '#F3E6D0',
  success:  '#16A34A',
  warning:  '#F59E0B',
  danger:   '#DC2626',
} as const;

/** Series colours for charts, in order of use. */
export const CHART_COLORS = [
  PALETTE.espresso,
  PALETTE.coffee,
  PALETTE.mocha,
  '#0D9488',          // teal
  '#0284C7',          // sky
  PALETTE.warning,
  PALETTE.success,
  PALETTE.muted,
] as const;
