// Pure helpers for freeing a table by hand (no React Native imports, so they can be unit-tested).
// Paying no longer frees a table (owner, 28 Dec 2026): staff free it, with a warning if a bill is unpaid.

export type FreeTableOutcome =
  | { result: 'freed' }
  | { result: 'unpaid'; message: string };

/** Read the server's reply to PATCH /tables/:id/status {status:'available'}. Throws for anything that is not freed or unpaid. */
export function readFreeTableReply(status: number, body: any): FreeTableOutcome {
  if (status >= 200 && status < 300) return { result: 'freed' };
  if (status === 409 && body?.code === 'UNPAID_BILL') {
    return { result: 'unpaid', message: body.message || 'This table has a bill not paid yet. Free it anyway?' };
  }
  // The other 409: the table still has an open billing session — only the cashier can close it.
  if (status === 409) throw new Error('This table is still open for billing. Ask the cashier to bill or close it first.');
  throw new Error(body?.message || 'Could not free the table. Try again.');
}

/** Body to send: force only after the waiter said "Free anyway". */
export function freeTableBody(force: boolean): { status: 'available'; force?: true } {
  return force ? { status: 'available', force: true } : { status: 'available' };
}

/** Total still unpaid on a table, from its table-summary rows (rupees, rounded to paise). */
export function unpaidOnTable(rows: Array<{ unpaidTotal?: number }>): number {
  const paise = rows.reduce((sum, r) => sum + Math.round((Number(r.unpaidTotal) || 0) * 100), 0);
  return paise / 100;
}
