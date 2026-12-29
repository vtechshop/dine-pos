import { apiFetch } from './client';
import type { Table, TableShape, SessionSummary } from '../types';

export async function fetchTables(): Promise<Table[]> {
  // GET /api/tables — returns array (not wrapped)
  return apiFetch<Table[]>('/tables');
}

export async function fetchOpenSessions(): Promise<SessionSummary[]> {
  // GET /api/sessions?status=open — returns { sessions, total } enriched with
  // guestCount, activeGuestCount, runningTotal aggregated on the backend.
  const res = await apiFetch<{ sessions: SessionSummary[] }>('/sessions?status=open');
  return res.sessions;
}

export async function openSession(tableId: string): Promise<{ session: SessionSummary & { _id: string } }> {
  return apiFetch<{ session: SessionSummary & { _id: string } }>('/sessions', {
    method: 'POST',
    body: JSON.stringify({ tableId }),
  });
}

export async function createTable(body: {
  number: number;
  name: string;
  capacity: number;
  shape: TableShape;
}): Promise<Table> {
  return apiFetch<Table>('/tables', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function updateTable(
  id: string,
  body: Partial<{ number: number; name: string; capacity: number; shape: TableShape; status: string }>,
): Promise<Table> {
  return apiFetch<Table>(`/tables/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

/** Set a table's status. The server refuses 'available' while a session is open (close it instead). */
export async function setTableStatus(id: string, status: Table['status'], opts: { force?: boolean } = {}): Promise<Table> {
  return apiFetch<Table>(`/tables/${id}/status`, {
    method: 'PATCH',
    // force: free it even with an unpaid bill (the server first answers 409 UNPAID_BILL)
    body: JSON.stringify(opts.force ? { status, force: true } : { status }),
  });
}

export async function deleteTable(id: string): Promise<void> {
  await apiFetch<unknown>(`/tables/${id}`, { method: 'DELETE' });
}
