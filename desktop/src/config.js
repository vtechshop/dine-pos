'use strict';
// Settings shared by the main process and the tests (no Electron imports here).

const DEFAULT_APP_URL = 'https://web.dinepos.happya.in/cashier';
const MAX_HTML_BYTES = 1024 * 1024; // a bill is a few KB; refuse anything absurd

/** The DinePOS address the window opens. DINEPOS_URL overrides it (local testing only). */
function appUrl(env = process.env) {
  const raw = env.DINEPOS_URL || DEFAULT_APP_URL;
  let u;
  try { u = new URL(raw); } catch { throw new Error(`DINEPOS_URL is not a valid address: ${raw}`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('DINEPOS_URL must start with https://');
  return u;
}

/** True when `url` is on the DinePOS site itself (same scheme, host and port). */
function isAppUrl(url, app) {
  try { return new URL(url).origin === app.origin; } catch { return false; }
}

/** What to do with a link or pop-up the site opens: stay in the app, or hand it to the normal browser. */
function linkAction(url, app) {
  if (url === 'about:blank' || isAppUrl(url, app)) return 'app';
  try {
    const p = new URL(url).protocol;
    if (p === 'https:' || p === 'http:' || p === 'mailto:' || p === 'tel:') return 'external';
  } catch { /* fall through */ }
  return 'block';
}

/** Checks a print request coming from the page. Returns an error message, or null when it is fine. */
function checkPrintRequest(html) {
  if (typeof html !== 'string' || !html.trim()) return 'Nothing to print';
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) return 'Bill is too large to print';
  return null;
}

/** Picks the printer to use: the saved one if it is still installed, else the system default (''). */
function choosePrinter(saved, installed) {
  if (saved && installed.some(p => p.name === saved)) return saved;
  return '';
}

module.exports = { DEFAULT_APP_URL, MAX_HTML_BYTES, appUrl, isAppUrl, linkAction, checkPrintRequest, choosePrinter };
