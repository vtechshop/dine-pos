// Real-time menu sync: when an admin saves a dish, category, add-on or hotel setting, every customer
// menu open at that hotel (app and QR web page) is told to load the menu again.
//   - The event carries no data. Each customer re-reads the public menu, so nothing private can leak.
//   - Customers sit in their own room per hotel (menu_<hotelId>): one hotel never hears another, and
//     customers do not receive the staff events sent to hotel_<hotelId>.
import type { NextFunction, Request, Response } from 'express';
import type { Socket } from 'socket.io';
import { getIo } from './ioRegistry';

const HOTEL_ID = /^[a-f\d]{24}$/i;
const menuRoom = (hotelId: string) => `menu_${hotelId.toLowerCase()}`;

const pending = new Map<string, ReturnType<typeof setTimeout>>();
const QUIET_MS = 1000;

/** Tell one hotel's open customer menus to refresh. Many saves in a row become one signal. */
export function notifyMenuChanged(hotelId: string): void {
  if (!HOTEL_ID.test(hotelId) || pending.has(hotelId)) return;
  const timer = setTimeout(() => {
    pending.delete(hotelId);
    getIo()?.to(menuRoom(hotelId)).emit('menu_changed');
  }, QUIET_MS);
  timer.unref?.();
  pending.set(hotelId, timer);
}

/** On the menu-editing routes: after a successful save, notify the hotel taken from the login token. */
export function menuSync(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    res.on('finish', () => {
      const hotelId = (req as Request & { hotelId?: unknown }).hotelId;
      if (hotelId && res.statusCode < 400) notifyMenuChanged(String(hotelId));
    });
  }
  next();
}

/** A customer menu joins its hotel's menu room; a phone is only ever in one hotel's room. */
export function registerMenuRoom(socket: Socket): void {
  socket.on('join_menu', (hotelId: unknown) => {
    if (typeof hotelId !== 'string' || !HOTEL_ID.test(hotelId)) return;
    for (const room of socket.rooms) if (room.startsWith('menu_')) void socket.leave(room);
    void socket.join(menuRoom(hotelId));
  });
}
