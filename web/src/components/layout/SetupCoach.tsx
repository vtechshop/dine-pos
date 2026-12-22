// Sticky-note coach for the setup steps (owner, 21 Dec 2026: "teach them how to do everything —
// a small sticky note near that on each step, with Got it"). While a setup step is open on its
// page, a short note points at the box or button to use next, with a soft ring around it.
// "Got it" hides that note on this device. Notes hide when the target is covered (a drawer is
// open) and move on by themselves when the step is done.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useSetupLock } from '../../context/SetupLockContext';
import { useSettings } from '../../context/SettingsContext';
import { useAuth } from '../../context/AuthContext';
import { coachNotes, stepOnPage } from '../../utils/getStarted';

type Box = { top: number; left: number; width: number; height: number };

const seenKey = (hotelId: string | null, sel: string) => `pos_coach_${hotelId ?? 'x'}_${sel}`;
const seen = (hotelId: string | null, sel: string) => {
  try { return localStorage.getItem(seenKey(hotelId, sel)) === '1'; } catch { return false; }
};

/** The element, if it is on screen and not covered by a drawer or dialog. */
function visibleTarget(sel: string): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) return null;
  // Already typed in (move on to the next empty box), or a tab that is already open.
  if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value.trim()) return null;
  if (el.getAttribute('aria-current')) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > window.innerHeight) return null;
  // The note itself never counts as covering its own box (otherwise it hides, the box is free
  // again, it shows again… — the note blinked when it sat close above a box).
  const hits = document.elementsFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12));
  const top = hits.find(h => !h.closest('[data-coach-ui]'));
  return top && (el === top || el.contains(top)) ? el : null;
}

export function SetupCoach() {
  const { locked, required } = useSetupLock();
  const { settings } = useSettings();
  const { hotelId } = useAuth();
  const { pathname, search } = useLocation();
  const [box, setBox] = useState<Box | null>(null);
  const [note, setNote] = useState<{ sel: string; text: string } | null>(null);
  const [, setDismissed] = useState(0);
  const noteRef = useRef<HTMLDivElement>(null);
  // The note's real height, measured after it is drawn, so it is placed clear of the box.
  const [noteH, setNoteH] = useState(96);

  const step = locked ? stepOnPage(required, pathname, search) : null;
  const candidates = step && !step.done ? coachNotes(step, settings).filter(c => !seen(hotelId, c.sel)) : [];
  const key = candidates.map(c => c.sel).join('|');

  // Find the first note whose target is showing, and follow it as the page scrolls or changes.
  useEffect(() => {
    if (!key) { setNote(null); setBox(null); return; }
    const tick = () => {
      let found: { sel: string; text: string } | null = null;
      let r: DOMRect | null = null;
      for (const c of candidates) {
        const el = visibleTarget(c.sel);
        if (el) { found = c; r = el.getBoundingClientRect(); break; }
      }
      setNote(prev => (prev?.sel === found?.sel ? prev : found));
      setBox(prev => {
        if (!r) return null;
        const next = { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) };
        return prev && prev.top === next.top && prev.left === next.left && prev.width === next.width && prev.height === next.height ? prev : next;
      });
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
    // candidates is rebuilt every render; key captures what matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useLayoutEffect(() => {
    const h = noteRef.current?.offsetHeight;
    if (h && h !== noteH) setNoteH(h);
  }, [note, box, noteH]);

  if (!note || !box) return null;

  const W = 264;
  const vw = window.innerWidth;
  const below = box.top + box.height + 12 + noteH < window.innerHeight;
  const left = Math.max(8, Math.min(box.left + box.width / 2 - W / 2, vw - W - 8));
  const top = below ? box.top + box.height + 12 : box.top - noteH - 12;
  const arrowX = Math.max(14, Math.min(box.left + box.width / 2 - left, W - 14));

  const gotIt = () => {
    try { localStorage.setItem(seenKey(hotelId, note.sel), '1'); } catch { /* private mode */ }
    setDismissed(n => n + 1);
  };

  return createPortal(
    <>
      <div
        aria-hidden
        data-coach-ui
        className="pointer-events-none fixed z-[60] animate-pulse rounded-lg ring-2 ring-amber-400 ring-offset-2"
        style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
      />
      <div
        ref={noteRef}
        role="note"
        data-coach-ui
        data-testid="setup-coach"
        data-target={note.sel}
        className="fixed z-[60] rounded-lg border border-amber-300 bg-amber-100 p-3 text-sm text-ink shadow-lg"
        style={{ top, left, width: W }}
      >
        <span
          aria-hidden
          className={`absolute h-3 w-3 rotate-45 border-amber-300 bg-amber-100 ${below ? '-top-1.5 border-l border-t' : '-bottom-1.5 border-b border-r'}`}
          style={{ left: arrowX - 6 }}
        />
        <p className="leading-snug">{note.text}</p>
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            onClick={gotIt}
            data-testid="coach-got-it"
            className="rounded-md bg-ink px-3 py-1 text-xs font-semibold text-white hover:bg-ink/85"
          >
            Got it
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
