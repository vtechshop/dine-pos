/** @type {import('tailwindcss').Config} */

// Theme: "Sunshine" — warm cream, coral orange, mango, teal. All colours come from the CSS
// variables in src/index.css (space-separated RGB, so opacity modifiers work).
const v = name => `rgb(var(--${name}) / <alpha-value>)`;

// Tailwind's stock green / red / amber / orange scales are used across the app for
// status colours. Re-derive them from the theme's success / danger / warning / coral so
// every status colour belongs to the palette, without touching each screen.
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(a, b, t) {
  const [r1, g1, b1] = hexToRgb(a); const [r2, g2, b2] = hexToRgb(b);
  const c = (x, y) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
  return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`;
}
/** A 50–900 scale whose `baseStep` is exactly `base`. */
function scale(base, baseStep) {
  const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
  const i0 = steps.indexOf(baseStep);
  // Lighter steps: fixed share of white per step, so pale tints (50/100) look alike
  const lighten = { 50: 0.92, 100: 0.84, 200: 0.68, 300: 0.5, 400: 0.3, 500: 0.14 };
  const darken  = [0.16, 0.32, 0.46, 0.58, 0.68];       // darker steps, by distance
  const out = {};
  steps.forEach((s, i) => {
    if (i === i0) out[s] = base;
    else if (i < i0) out[s] = mix(base, '#ffffff', lighten[s]);
    else out[s] = mix(base, '#1a0f12', darken[i - i0 - 1] ?? 0.75);
  });
  return out;
}

const success = scale('#16A34A', 600);   // garden green (veg, paid, OK)
const danger  = scale('#DC2626', 600);   // tomato red (non-veg, errors)
const warning = scale('#F59E0B', 500);   // mango / marigold
const coral   = scale('#EA580C', 600);   // coral orange
const berry   = scale('#DB2777', 600);   // strawberry pink
const tealS   = scale('#0D9488', 600);   // sky teal (Pay)
const warmGray = scale('#78716C', 500);  // greys lean warm to sit on cream
const sky     = scale('#0284C7', 600);   // "info" blue
const lilac   = scale('#7C3AED', 600);   // purple / violet accents

export default {
  // The app is light-only. Without this, Tailwind's default ('media') applies
  // dark: variants whenever the OS is in dark mode, mixing dark-mode colours
  // into light pages.
  darkMode: 'class',
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
    '../../packages/shared/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      colors: {
        brand:   v('brand'),    // #C2410C coral orange — primary buttons, active / selected
        ink:     v('ink'),      // #1E1510 — primary text
        canvas:  v('canvas'),   // #FFFFFF — cards, header, inputs
        mist:    v('mist'),     // #FAF8F2 — page background
        border:  v('border'),   // #F3E6D0 — dividers and input borders
        'border-strong': v('border-strong'), // #E2C9A0 — a step firmer than border (dish Add buttons)
        coffee:  v('coffee'),   // #292017 deep espresso — dark surfaces
        mocha:   v('mocha'),    // #D97706 amber accent
        ivory:   v('ivory'),    // #FCF6EC sunny cream — sidebar, soft panels
        beige:   v('beige'),    // #FBEBD3 warm sand — hover / neutral buttons
        muted:   v('muted'),    // #78716C — secondary text
        umber:   v('umber'),    // #57534E — nav text, unselected categories, labels
        clay:    v('clay'),     // #8C7B6B — nav icons
        paper:   v('paper'),    // #FFFBF3 — total section, photo frames
        action:  v('action'),   // #C2410C — important actions (Add)
        'action-press': v('action-press'), // #9A3412 — pressed
        success: v('success'),  // #16A34A
        warning: v('warning'),  // #F59E0B
        danger:  v('danger'),   // #DC2626
        sun:     v('sun'),      // #F59E0B mango — selected nav item / category
        pay:     v('pay'),      // #0F766E teal — Pay buttons
        // Status scales derived from the theme (see note above)
        green: success, emerald: success, teal: tealS,
        red: danger, rose: danger,
        amber: warning, yellow: warning,
        orange: coral, pink: berry,
        gray: warmGray, slate: warmGray, neutral: warmGray, zinc: warmGray, stone: warmGray,
        blue: sky, sky, indigo: sky,
        purple: lilac, violet: lilac,
      },
      textColor: { brand: v('brand-ink') },
      // Dark surfaces (bg-ink buttons, bg-ink/5 header tints) are deep espresso.
      backgroundColor: { ink: v('coffee') },
      boxShadow: {
        sm: '0 1px 2px 0 rgb(74 51 37 / 0.05), 0 1px 3px 0 rgb(74 51 37 / 0.04)',
        DEFAULT: '0 2px 6px -1px rgb(74 51 37 / 0.07), 0 1px 3px -1px rgb(74 51 37 / 0.05)',
        md: '0 6px 14px -4px rgb(74 51 37 / 0.10)',
        lg: '0 12px 24px -8px rgb(74 51 37 / 0.14)',
      },
    },
  },
  plugins: [],
};
