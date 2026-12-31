// One Socket.IO room per waiter, so an alert can go to a single waiter's phone.
// Joined on the server from the waiter's login token only; clients cannot ask for it
// (the 'join' event scopes any name under hotel_<id>_table_…).
export function waiterRoom(hotelId: string, waiterId: string): string {
  return `waiter_${hotelId}_${waiterId}`;
}

/** The waiter id from a decoded login token, or '' when it is not a waiter token. */
export function waiterIdFromToken(decoded: { role?: unknown; waiterId?: unknown }): string {
  if (decoded.role !== 'waiter' || typeof decoded.waiterId !== 'string') return '';
  return /^[a-f\d]{24}$/i.test(decoded.waiterId) ? decoded.waiterId : '';
}
