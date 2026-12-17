// New-order alert sound (owner request, Dec 2026: "make sound for new order").
//
// A clear "ding-dong" rung three times (~2.5 s) when an order arrives from somewhere else:
// QR menu, waiter phone, kiosk, Swiggy / Zomato, or another counter. Bills placed on this
// screen do not ring — the cashier already knows about them.
//
// Browsers only allow sound after the person has clicked or pressed a key on the page, so the
// shared AudioContext is resumed on the first interaction (see unlockOrderSound). The desktop
// app allows sound without that.

type AudioCtor = new () => AudioContext;

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const w = (typeof window !== 'undefined' ? window : undefined) as
    { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor } | undefined;
  const Ctor: AudioCtor | undefined = w?.AudioContext ?? w?.webkitAudioContext;
  if (!Ctor) return null;
  try { ctx = new Ctor(); } catch { ctx = null; }
  return ctx;
}

/** Call on the first click / key press so later alerts can play. Safe to call often. */
export function unlockOrderSound(): void {
  const c = audio();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
}

/** Ding (E6) – dong (C6), three times. */
export const CHIME_NOTES: ReadonlyArray<{ at: number; freq: number }> = [0, 0.9, 1.8].flatMap(start => [
  { at: start,       freq: 1318.5 },
  { at: start + 0.3, freq: 1046.5 },
]);
const NOTE_SECONDS = 0.65;
const VOLUME = 0.6;

function bell(c: AudioContext, at: number, freq: number): void {
  // A sine plus a quieter octave above sounds like a bell rather than a beep.
  const gain = c.createGain();
  gain.connect(c.destination);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(VOLUME, at + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + NOTE_SECONDS);
  for (const [mult, level] of [[1, 1], [2, 0.25]] as const) {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * mult, at);
    g.gain.setValueAtTime(level, at);
    osc.connect(g);
    g.connect(gain);
    osc.start(at);
    osc.stop(at + NOTE_SECONDS + 0.05);
  }
}

/** Ring the new-order chime. Never throws: a missing / blocked sound must not break orders. */
export function playNewOrderChime(): void {
  try {
    const c = audio();
    if (!c) return;
    if (c.state === 'suspended') c.resume().catch(() => {});
    const t0 = c.currentTime + 0.05;
    for (const n of CHIME_NOTES) bell(c, t0 + n.at, n.freq);
  } catch {
    // audio not available — ignore
  }
}

// ── Orders placed on this screen ─────────────────────────────────────────────
// The server announces every new order to every screen of the hotel, including the one that
// placed it, and that announcement can arrive before the reply to our own request. So the
// alert waits OWN_ORDER_WAIT_MS before deciding whether the order was ours.

export const OWN_ORDER_WAIT_MS = 2_000;
const OWN_ORDER_TTL_MS = 120_000;
const ownOrders = new Map<string, number>();   // order id → when it was marked

/** Remember an order this screen created or sent to the kitchen (so it does not ring here). */
export function markOwnOrder(id: unknown, now: number = Date.now()): void {
  if (id === undefined || id === null || id === '') return;
  for (const [k, t] of ownOrders) if (now - t > OWN_ORDER_TTL_MS) ownOrders.delete(k);
  ownOrders.set(String(id), now);
}

export function isOwnOrder(id: unknown, now: number = Date.now()): boolean {
  const t = ownOrders.get(String(id));
  return t !== undefined && now - t <= OWN_ORDER_TTL_MS;
}

/** Test helper. */
export function _resetOwnOrders(): void { ownOrders.clear(); }
