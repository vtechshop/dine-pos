// How long ago an order was placed, for order cards.
// Under an hour: mm:ss. After that mm:ss stops being readable ("1829:26"), so show
// hours and minutes, then days and hours (same style as the kitchen display).
export const formatElapsed = (createdAt: string | number | Date): string => {
  // The device clock may be behind the server, so never show a negative time
  const secs = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 1000));
  const mins = Math.floor(secs / 60);
  if (mins >= 1440) return `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
  if (mins >= 60) return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  return `${String(mins).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
};
