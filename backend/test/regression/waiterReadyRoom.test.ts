/**
 * Owner (28 Dec 2026): "food ready" must reach only the waiter who placed the order.
 * Each waiter's socket joins its own room, taken from the waiter's login token only.
 */
import { waiterRoom, waiterIdFromToken } from '../../src/utils/waiterRoom';

const HOTEL  = '64b000000000000000000001';
const WAITER = '64b0000000000000000000aa';

describe('Waiter ready-alert room', () => {
  it('WR-1: a waiter token gives that waiter\'s id', () => {
    expect(waiterIdFromToken({ role: 'waiter', waiterId: WAITER })).toBe(WAITER);
  });

  it('WR-2: other roles never get a waiter room', () => {
    for (const role of ['admin', 'cashier', 'kitchen', undefined]) {
      expect(waiterIdFromToken({ role, waiterId: WAITER })).toBe('');
    }
  });

  it('WR-3: a malformed waiter id is ignored', () => {
    expect(waiterIdFromToken({ role: 'waiter', waiterId: 'hotel_x' })).toBe('');
    expect(waiterIdFromToken({ role: 'waiter', waiterId: 42 })).toBe('');
    expect(waiterIdFromToken({ role: 'waiter' })).toBe('');
  });

  it('WR-4: the room is scoped to the hotel and the waiter', () => {
    expect(waiterRoom(HOTEL, WAITER)).toBe(`waiter_${HOTEL}_${WAITER}`);
    expect(waiterRoom(HOTEL, WAITER)).not.toBe(`hotel_${HOTEL}`);
  });
});
