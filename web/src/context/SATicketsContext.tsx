import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { fetchTickets, type SupportTicket } from '../api/saTickets';

// Watches support tickets for the Super Admin console: what needs a reply,
// what is new since last seen, and a toast for anything that just arrived.

const SEEN_KEY = 'sa_ticket_seen';
// A support ticket means a hotel needs help now: check often, and keep checking (more slowly) while the
// tab is in the background, so a ticket is announced even when the Super Admin is in another tab.
const POLL_VISIBLE_MS = 15_000;
const POLL_HIDDEN_MS  = 60_000;

/** Two short rising tones — distinct from the single new-order beep. Silently skipped if audio is blocked. */
export function playTicketAlert(): void {
  try {
    const AudioCtx = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx() as AudioContext;
    [[660, 0], [990, 0.22]].forEach(([freq, at]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.4, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + 0.2);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + 0.2);
    });
    setTimeout(() => { ctx.close().catch(() => {}); }, 800);
  } catch { /* audio not available */ }
}

/** Waiting on us: never answered, or the hotel wrote last. */
export function needsReply(t: SupportTicket): boolean {
  if (t.status === 'resolved' || t.status === 'closed') return false;
  if (t.status === 'open') return true;
  const last = t.replies[t.replies.length - 1];
  return !!last && last.by === 'hotel';
}

/** Changes whenever the hotel adds something (new ticket or new reply). */
const activityKey = (t: SupportTicket) => `${t._id}:${t.replies.length}`;

function loadSeen(): Set<string> {
  try { return new Set<string>(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]); }
  catch { return new Set<string>(); }
}
function saveSeen(s: Set<string>) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-500))); } catch { /* storage blocked */ }
}

interface Ctx {
  waiting:   SupportTicket[];   // tickets that need a reply
  unseen:    SupportTicket[];   // waiting tickets not looked at yet
  latestNew: SupportTicket | null;   // most recent arrival this session (for the toast)
  refresh:   () => Promise<void>;
  markSeen:  () => void;
}

const SATicketsCtx = createContext<Ctx>({
  waiting: [], unseen: [], latestNew: null, refresh: async () => {}, markSeen: () => {},
});

export const useSATickets = () => useContext(SATicketsCtx);

export function SATicketsProvider({ children }: { children: ReactNode }) {
  const [tickets, setTickets]     = useState<SupportTicket[]>([]);
  const [seen, setSeen]           = useState<Set<string>>(loadSeen);
  const [latestNew, setLatestNew] = useState<SupportTicket | null>(null);
  const known = useRef<Set<string> | null>(null);   // activity keys at the previous poll

  const refresh = useCallback(async () => {
    try {
      const list = await fetchTickets();
      const keys = new Set(list.filter(needsReply).map(activityKey));
      if (known.current) {
        // Something that wasn't waiting at the last poll → announce it
        const arrived = list.filter(t => needsReply(t) && !known.current!.has(activityKey(t)));
        if (arrived.length) {
          const newest = [...arrived].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]!;
          setLatestNew(newest);
          playTicketAlert();
          if ('Notification' in window && Notification.permission === 'granted') {
            try {
              const n = new Notification(newest.replies.length ? 'Hotel replied to a support ticket' : 'New support ticket', {
                body: `${newest.hotelName}: ${newest.subject}`,
                icon: '/branding/favicon.ico',
                tag: 'sa-support-ticket',   // one notification at a time, replaced by the newest
                requireInteraction: true,   // stays until clicked or closed
              });
              n.onclick = () => { window.focus(); window.location.assign(`/super-admin/tickets?id=${newest._id}`); n.close(); };
            } catch { /* ignore */ }
          }
        }
      }
      known.current = keys;
      setTickets(list);
    } catch { /* keep last known list; the tickets page shows errors */ }
  }, []);

  useEffect(() => {
    void refresh();
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const loop = () => {
      timer = setTimeout(async () => {
        await refresh();
        if (!stopped) loop();
      }, document.visibilityState === 'hidden' ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
    };
    loop();
    // Coming back to the tab: check straight away
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [refresh]);

  const waiting = useMemo(() => tickets.filter(needsReply), [tickets]);

  // Count in the browser tab title, so a waiting ticket shows from any other tab
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) Support ticket · /, '');
    document.title = waiting.length ? `(${waiting.length}) Support ticket · ${base}` : base;
  }, [waiting.length]);

  const unseen  = useMemo(() => waiting.filter(t => !seen.has(activityKey(t))), [waiting, seen]);

  const markSeen = useCallback(() => {
    setSeen(prev => {
      const next = new Set([...prev, ...waiting.map(activityKey)]);
      saveSeen(next);
      return next;
    });
  }, [waiting]);

  return (
    <SATicketsCtx.Provider value={{ waiting, unseen, latestNew, refresh, markSeen }}>
      {children}
    </SATicketsCtx.Provider>
  );
}
