// Owner (28 Dec 2026): paying the bill must not free a table — the waiter frees it by hand.
//
// A table is busy while:
//   • staff marked it occupied (Table.status, e.g. a dining session or "Mark occupied"), or
//   • it has any order since it was last freed by hand (Table.freedAt) — unpaid or paid.
// Cancelled / rejected orders never keep a table busy.
import mongoose from 'mongoose';
import Order from '../models/Order';
import Table from '../models/Table';

// Paid orders started keeping a table busy with this change. Orders paid before it keep the old
// rule (payment freed the table), so tables don't all turn busy the moment it goes live.
export const FREE_BY_HAND_SINCE = new Date('2026-12-28T12:00:00Z');

export const OPEN_ORDER_STATUSES = ['payment_pending', 'pending', 'preparing', 'ready', 'served'];
const BUSY_ORDER_STATUSES = [...OPEN_ORDER_STATUSES, 'completed'];

export interface TableLike { _id: unknown; number: number; name?: string; status?: string; freedAt?: Date | null }
interface OrderLike {
  tableNumber?: string; status?: string; createdAt?: Date; completedAt?: Date | null;
  grandTotal?: number; amountSettled?: number; paymentTime?: Date | null;
}

/** Orders name their table in different ways: "6", the table's name, "T6", "Table 6". */
export function isSameTable(orderTable: unknown, table: TableLike): boolean {
  const o = String(orderTable ?? '').trim().toLowerCase();
  if (!o) return false;
  const num = String(table.number).toLowerCase();
  if (o === num) return true;
  if (table.name && o === table.name.trim().toLowerCase()) return true;
  const m = o.match(/^(?:t|table)\s*#?\s*0*(\d+[a-z]?)$/);
  return !!m && m[1] === num;
}

/** Does this order still keep its table busy? */
export function keepsTableBusy(order: OrderLike, table: TableLike | undefined): boolean {
  if (!BUSY_ORDER_STATUSES.includes(String(order.status))) return false;
  const created = order.createdAt ? new Date(order.createdAt) : null;
  if (table?.freedAt && created && created <= new Date(table.freedAt)) return false;
  if (order.status === 'completed') {
    // Without a table record there is nothing to free by hand, so paid orders don't count.
    if (!table) return false;
    const paidAt = order.completedAt ? new Date(order.completedAt) : created;
    if (!paidAt || paidAt < FREE_BY_HAND_SINCE) return false;
  }
  return true;
}

// Paid at the counter before cooking (paymentTime set) owes nothing even while still open.
export const amountDue = (o: OrderLike): number => o.paymentTime ? 0 :
  Math.max(0, Math.round(((Number(o.grandTotal) || 0) - (Number(o.amountSettled) || 0)) * 100) / 100);

const since24h = () => new Date(Date.now() - 24 * 60 * 60 * 1000);

export interface TableSummaryRow {
  tableNumber: string; orderCount: number; hasReady: boolean;
  unpaidCount: number; unpaidTotal: number;
}

/** Busy tables for the waiter home screen, keyed by the table number the orders use. */
export async function buildTableSummary(hotelId: string): Promise<TableSummaryRow[]> {
  const hid = new mongoose.Types.ObjectId(hotelId);
  const [tables, orders] = await Promise.all([
    Table.find({ hotelId: hid }, { number: 1, name: 1, status: 1, freedAt: 1 }).lean<TableLike[]>(),
    Order.find(
      { hotelId: hid, status: { $in: BUSY_ORDER_STATUSES }, isParcel: false, createdAt: { $gte: since24h() } },
      { tableNumber: 1, status: 1, createdAt: 1, completedAt: 1, grandTotal: 1, amountSettled: 1, paymentTime: 1 },
    ).lean<OrderLike[]>(),
  ]);

  const rows = new Map<string, TableSummaryRow>();
  const seenTables = new Set<string>();
  for (const o of orders) {
    const key = String(o.tableNumber || '');
    if (!key) continue;
    const table = tables.find(t => isSameTable(key, t));
    if (!keepsTableBusy(o, table)) continue;
    if (table) seenTables.add(String(table._id));
    let row = rows.get(key);
    if (!row) { row = { tableNumber: key, orderCount: 0, hasReady: false, unpaidCount: 0, unpaidTotal: 0 }; rows.set(key, row); }
    row.orderCount++;
    if (o.status === 'ready') row.hasReady = true;
    if (OPEN_ORDER_STATUSES.includes(String(o.status)) && amountDue(o) > 0) {
      row.unpaidCount++;
      row.unpaidTotal = Math.round((row.unpaidTotal + amountDue(o)) * 100) / 100;
    }
  }
  // Marked occupied by staff (e.g. a session that was billed) with no order counted above.
  for (const t of tables) {
    if (t.status === 'occupied' && !seenTables.has(String(t._id))) {
      rows.set(String(t.number), { tableNumber: String(t.number), orderCount: 0, hasReady: false, unpaidCount: 0, unpaidTotal: 0 });
    }
  }
  return [...rows.values()];
}

/** Unpaid orders still on a table (since it was last freed) — shown before freeing it. */
export async function unpaidOrdersOnTable(hotelId: string, table: TableLike): Promise<{ count: number; total: number }> {
  const orders = await Order.find(
    {
      hotelId: new mongoose.Types.ObjectId(hotelId), status: { $in: OPEN_ORDER_STATUSES }, isParcel: false,
      createdAt: { $gte: since24h() },
    },
    { tableNumber: 1, status: 1, createdAt: 1, grandTotal: 1, amountSettled: 1, paymentTime: 1 },
  ).lean<OrderLike[]>();
  const open = orders.filter(o => isSameTable(o.tableNumber, table) && keepsTableBusy(o, table) && amountDue(o) > 0);
  return { count: open.length, total: Math.round(open.reduce((s, o) => s + amountDue(o), 0) * 100) / 100 };
}
