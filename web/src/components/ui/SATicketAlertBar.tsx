import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BellRing, LifeBuoy } from 'lucide-react';
import { useSATickets } from '../../context/SATicketsContext';
import type { SupportTicket } from '../../api/saTickets';

/** When the hotel last wrote: the ticket itself, or its latest reply. */
function waitingSince(t: SupportTicket): string {
  const last = t.replies[t.replies.length - 1];
  return last && last.by === 'hotel' ? last.createdAt : t.createdAt;
}

function waitedFor(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ${mins % 60} min`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/**
 * Red bar at the top of every Super Admin page while a support ticket is waiting for a reply.
 * A ticket means a hotel needs help now, so it stays in view (not just a sidebar count) until
 * someone replies. Also offers to turn on desktop alerts (the browser asks once).
 */
export function SATicketAlertBar() {
  const { waiting } = useSATickets();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => Date.now());
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(
    () => ('Notification' in window ? Notification.permission : 'unsupported'),
  );

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  // On the tickets page itself the list is already in front of the Super Admin
  if (waiting.length === 0 || pathname.startsWith('/super-admin/tickets')) return null;

  const oldest = [...waiting].sort((a, b) => waitingSince(a).localeCompare(waitingSince(b)))[0]!;
  const count = waiting.length;

  return (
    <div role="alert" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-red-200 bg-red-50 px-4 py-2.5 sm:px-6">
      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600" aria-hidden="true">
        <span className="absolute inset-0 animate-ping rounded-full bg-red-200 opacity-60" />
        <LifeBuoy size={16} className="relative" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-red-800">
          {count} support ticket{count === 1 ? '' : 's'} waiting for a reply
        </p>
        <p className="truncate text-xs text-red-700/80">
          {count > 1 ? 'Oldest: ' : ''}{oldest.hotelName} — {oldest.subject} · waiting {waitedFor(waitingSince(oldest), now)}
        </p>
      </div>
      {perm === 'default' && (
        <button
          type="button"
          onClick={async () => { try { setPerm(await Notification.requestPermission()); } catch { /* ignore */ } }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-canvas px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100"
        >
          <BellRing size={13} /> Turn on alerts
        </button>
      )}
      <button
        type="button"
        onClick={() => navigate(count === 1 ? `/super-admin/tickets?id=${oldest._id}` : '/super-admin/tickets')}
        className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700"
      >
        Open {count === 1 ? 'ticket' : 'tickets'}
      </button>
    </div>
  );
}
