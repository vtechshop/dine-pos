import { useEffect, useState } from 'react';
import { deleteHotel, getHotelSetup, type Hotel, type HotelSetup } from '../../api/superAdmin';
import { outsideClose } from '../../utils/outsideClose';
import { Spinner } from '../ui/Spinner';

/** Deleting a hotel cannot be undone: shows what goes, and asks for the hotel's name first. */
export function DeleteHotelDialog({ hotel, onClose, onDeleted }: {
  hotel: Hotel;
  onClose: () => void;
  onDeleted: (message: string) => void;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<HotelSetup['counts'] | null>(null);
  const matches = typed.trim() === hotel.hotelName.trim();

  useEffect(() => {
    let live = true;
    getHotelSetup(hotel._id).then(s => { if (live) setCounts(s.counts); }).catch(() => {});
    return () => { live = false; };
  }, [hotel._id]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    try {
      onDeleted((await deleteHotel(hotel._id, typed.trim())).message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete this hotel');
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" {...outsideClose(() => { if (!busy) onClose(); })}>
      <form
        onSubmit={submit}
        onKeyDown={e => { if (e.key === 'Escape' && !busy) onClose(); }}
        role="dialog" aria-modal="true" aria-label="Delete hotel"
        className="w-full max-w-md rounded-2xl border border-border bg-canvas p-6 shadow-xl"
      >
        <h2 className="mb-2 text-base font-bold text-ink">Delete {hotel.hotelName}?</h2>
        <p className="text-sm text-ink/60">
          The hotel, its menu, orders, bills, staff, customers and settings are removed for good, and its logins stop working.
          This cannot be undone.
        </p>
        {counts && (
          <p className="mt-3 rounded-lg bg-mist px-3 py-2 text-sm font-medium text-ink" data-testid="delete-counts">
            {counts.orders !== undefined && <>{counts.orders} orders · </>}{counts.items} items · {counts.tables} tables
          </p>
        )}
        <label className="mt-4 block text-sm text-ink/70" htmlFor="delete-hotel-name">
          Type <b className="text-ink">{hotel.hotelName.trim()}</b> to confirm
        </label>
        <input
          id="delete-hotel-name" value={typed} onChange={e => setTyped(e.target.value)} autoFocus autoComplete="off"
          className="mt-1.5 block w-full rounded-lg border border-border bg-canvas px-3 py-2.5 text-sm text-ink outline-none focus:border-red-300 focus:ring-2 focus:ring-red-100"
        />
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex gap-3">
          <button
            type="submit" disabled={!matches || busy}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-600 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-40"
          >
            {busy && <Spinner size="sm" />}{busy ? 'Deleting…' : 'Delete hotel'}
          </button>
          <button type="button" onClick={onClose} disabled={busy}
            className="rounded-lg border border-border px-4 py-2.5 text-sm text-ink/60 transition hover:bg-mist disabled:opacity-40">
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
