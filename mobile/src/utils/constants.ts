// API Base URL - change this to your backend server IP
export const API_BASE_URL = 'https://dine-pos-eknm.onrender.com/api';

// Must match versionName in android/app/build.gradle
export const APP_VERSION = '1.5.2';
export const UPI_ID = '';
export const UPI_NAME = 'Dine POS';

// ── Warm Restaurant Theme — KFC / Zomato inspired ─────────────────────────
// Light, vibrant, appetizing — like real fast food chains
export const Colors = {
  // ── Brand: same palette as the web app (web/src/index.css) ──
  primary:       '#C2410C',   // coral orange (web --brand)
  primaryDark:   '#9A3412',
  primaryLight:  '#EA580C',
  primaryGlow:   'rgba(194,65,12,0.18)',
  primaryBg:     'rgba(194,65,12,0.09)',

  // ── Accent: amber ──
  accent:        '#D97706',   // amber (web --mocha)
  accentDark:    '#B45309',
  accentGlow:    'rgba(217,119,6,0.18)',
  accentBg:      'rgba(245,158,11,0.12)',

  // ── Backgrounds ──
  background:    '#FAF8F2',   // page background (web --mist)
  surface:       '#FFFFFF',   // cards (web --canvas)
  card:          '#FFFBF3',   // soft panel (web --paper)
  cardHover:     '#292017',
  elevated:      '#FBEBD3',   // warm sand (web --beige)
  overlay:       'rgba(30,21,16,0.6)',

  // ── Borders ──
  border:        '#F3E6D0',   // web --border
  borderLight:   '#F8F0E2',
  borderFocus:   '#C2410C',

  // ── Text ──
  text:          '#1E1510',   // web --ink
  textSecondary: '#78716C',   // web --muted
  textMuted:     '#A8A29E',

  // ── Status ──
  success:       '#16A34A',
  successDark:   '#15803D',
  successGlow:   'rgba(22,163,74,0.18)',
  successBg:     'rgba(22,163,74,0.09)',
  danger:        '#DC2626',
  dangerDark:    '#B91C1C',
  dangerGlow:    'rgba(220,38,38,0.18)',
  dangerBg:      'rgba(220,38,38,0.09)',
  warning:       '#D97706',
  warningBg:     'rgba(245,158,11,0.12)',
  info:          '#0284C7',
  infoBg:        'rgba(2,132,199,0.09)',

  // ── Food indicators (FSSAI) ──
  veg:           '#16A34A',
  vegBg:         'rgba(22,163,74,0.12)',
  nonVeg:        '#DC2626',
  nonVegBg:      'rgba(220,38,38,0.12)',

  // ── Payment ──
  cash:          '#16A34A',
  cashBg:        'rgba(22,163,74,0.12)',
  upi:           '#7C3AED',
  upiBg:         'rgba(124,58,237,0.12)',
  cardPayment:   '#0284C7',
  cardBg:        'rgba(2,132,199,0.12)',
  split:         '#D97706',
  splitBg:       'rgba(245,158,11,0.12)',

  // ── Order status ──
  statusPending:     '#D97706',
  statusPendingBg:   'rgba(245,158,11,0.12)',
  statusPreparing:   '#0284C7',
  statusPreparingBg: 'rgba(2,132,199,0.12)',
  statusReady:       '#16A34A',
  statusReadyBg:     'rgba(22,163,74,0.12)',
  statusCompleted:   '#78716C',
  statusCompletedBg: 'rgba(120,113,108,0.12)',
  statusCancelled:   '#DC2626',
  statusCancelledBg: 'rgba(220,38,38,0.12)',

  // ── Delivery platforms ──
  swiggy:        '#FC8019',
  swiggyBg:      'rgba(252,128,25,0.10)',
  zomato:        '#E23744',
  zomatoBg:      'rgba(226,55,68,0.10)',

  // ── Communication ──
  whatsApp:      '#25D366',
  whatsAppBg:    'rgba(37,211,102,0.10)',

  // ── Order status: served ──
  served:        '#0F766E',
  servedBg:      'rgba(15,118,110,0.10)',

  // ── Inventory / ingredient category ──
  ingredient:    '#8C7B6B',
  ingredientBg:  'rgba(140,123,107,0.10)',

  // ── Bookings / reservations ──
  bookings:      '#7C3AED',
  bookingsBg:    'rgba(124,58,237,0.10)',

  // ── Pay buttons: teal, as on the web ──
  pay:           '#0F766E',
  payDark:       '#115E59',

  white:         '#FFFFFF',
  black:         '#000000',
  transparent:   'transparent',
};

// ── Font Weight ───────────────────────────────────────────────────────────────
export const FontWeight = {
  regular:   '400',
  medium:    '500',
  semibold:  '600',
  bold:      '700',
  extrabold: '800',
  black:     '900',
} as const;

// ── Spacing ──────────────────────────────────────────────────────────────────
export const Spacing = {
  xs:   4,
  sm:   8,
  md:   12,
  lg:   16,
  xl:   20,
  xxl:  24,
  xxxl: 32,
};

// ── Typography ────────────────────────────────────────────────────────────────
export const FontSize = {
  xs:    10,
  sm:    12,
  md:    14,
  lg:    16,
  xl:    18,
  xxl:   22,
  xxxl:  28,
  title: 34,
  hero:  42,
};

// ── Border Radius ─────────────────────────────────────────────────────────────
export const BorderRadius = {
  xs:    4,
  sm:    8,
  md:    12,
  lg:    16,
  xl:    22,
  xxl:   28,
  xxxl:  36,
  round: 999,
};

// ── Shadows (warm-toned for light background) ─────────────────────────────────
export const Shadows = {
  sm: {
    shadowColor: '#4A3325',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.10,
    shadowRadius: 4,
    elevation: 3,
  },
  md: {
    shadowColor: '#4A3325',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.13,
    shadowRadius: 8,
    elevation: 6,
  },
  lg: {
    shadowColor: '#4A3325',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 12,
  },
  primary: {
    shadowColor: '#C2410C',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
  success: {
    shadowColor: '#16A34A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 8,
  },
};
