import { Router, Response } from 'express';
import Table from '../models/Table';
import TableSession from '../models/TableSession';
import { authMiddleware, requireAdmin, requireWaiterOrCashierOrAdmin, AuthRequest } from '../middleware/auth';
import { requireFeature } from '../middleware/requireFeature';
import { logAudit } from '../utils/audit';
import { sendError } from '../utils/sendError';
import { unpaidOrdersOnTable } from '../utils/tableBusy';
import { io } from '../server';

const router = Router();
router.use(authMiddleware);
router.use(requireFeature('tables'));
// requireAdmin is applied per write-route — all authenticated roles can read tables (waiter/kitchen need to see layout)

// GET all tables for hotel — waiter, kitchen, cashier, admin all need to read tables
router.get('/', async (req: AuthRequest, res: Response) => {
  try {
    const tables = await Table.find({ hotelId: req.hotelId }).sort({ number: 1 });
    res.json(tables);
  } catch (error) {
    sendError(res, 500, 'Failed to fetch tables', error);
  }
});

// POST create table — admin only
router.post('/', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const table = new Table({ ...req.body, hotelId: req.hotelId });
    await table.save();
    logAudit(req, 'table.created', 'table', String((table as any)._id), { number: (table as any).number });
    res.status(201).json(table);
  } catch (error: any) {
    if ((error as any).code === 11000) return res.status(400).json({ message: 'Table number already exists' });
    sendError(res, 400, 'Invalid data', error);
  }
});

// PUT update table — admin only
router.put('/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, number, capacity, shape, floor } = req.body;
    const update: Record<string, unknown> = {};
    if (name     !== undefined) update.name     = name;
    if (number   !== undefined) update.number   = number;
    if (capacity !== undefined) update.capacity = capacity;
    if (shape    !== undefined) update.shape    = shape;
    if (floor    !== undefined) update.floor    = floor;
    const table = await Table.findOneAndUpdate(
      { _id: req.params.id, hotelId: req.hotelId },
      update,
      { new: true, runValidators: true }
    );
    if (!table) return res.status(404).json({ message: 'Table not found' });
    logAudit(req, 'table.updated', 'table', req.params.id);
    res.json(table);
  } catch (error) {
    sendError(res, 400, 'Invalid data', error);
  }
});

// PATCH table status — waiter/cashier/admin only; kitchen must not change table state
router.patch('/:id/status', requireWaiterOrCashierOrAdmin, async (req: AuthRequest, res: Response) => {
  const { status, currentOrderId, force } = req.body;
  const allowed = ['available', 'occupied', 'reserved', 'inactive'];
  if (!allowed.includes(status)) return res.status(400).json({ message: 'Invalid status' });
  try {
    // Freeing a table with an open session orphans the session: the table looks
    // available but can't be opened (POST /sessions 409s). Close the session instead.
    if (status === 'available') {
      const openSession = await TableSession.findOne(
        { tableId: req.params.id, hotelId: req.hotelId, status: 'open' }, '_id',
      ).lean();
      if (openSession) {
        return res.status(409).json({
          message: 'Table has an open session. Bill or close the session to free the table.',
          sessionId: openSession._id,
        });
      }
    }

    // Freeing by hand (owner, 28 Dec 2026): warn first when a bill is still unpaid;
    // sending force: true frees it anyway. The unpaid orders stay in Pending Bills.
    let unpaid = { count: 0, total: 0 };
    if (status === 'available') {
      const t = await Table.findOne({ _id: req.params.id, hotelId: req.hotelId }, { number: 1, name: 1, status: 1, freedAt: 1 }).lean();
      if (!t) return res.status(404).json({ message: 'Table not found' });
      unpaid = await unpaidOrdersOnTable(req.hotelId!, t);
      if (unpaid.count > 0 && force !== true) {
        const label = t.name || `Table ${t.number}`;
        return res.status(409).json({
          code: 'UNPAID_BILL',
          message: `${label} has ${unpaid.count} bill${unpaid.count > 1 ? 's' : ''} not paid yet (₹${unpaid.total.toFixed(2)}). Free it anyway?`,
          unpaidCount: unpaid.count,
          unpaidTotal: unpaid.total,
        });
      }
    }

    const update: any = { status };
    if (status === 'available') { update.currentOrderId = null; update.freedAt = new Date(); }
    if (currentOrderId) update.currentOrderId = currentOrderId;

    const table = await Table.findOneAndUpdate(
      { _id: req.params.id, hotelId: req.hotelId },
      update,
      { new: true }
    );
    if (!table) return res.status(404).json({ message: 'Table not found' });
    logAudit(req, 'table.status_changed', 'table', req.params.id,
      status === 'available' && unpaid.count > 0 ? { status, freedWithUnpaid: unpaid.count, unpaidTotal: unpaid.total } : { status });
    if (status === 'available') {
      // Waiter phones and the website reload Busy / Free on this.
      io.to(`hotel_${req.hotelId}`).emit('table_freed', { tableId: table._id, tableNumber: String(table.number) });
    }
    res.json(table);
  } catch (error) {
    sendError(res, 500, 'Failed to update table status', error);
  }
});

// DELETE table — admin only
router.delete('/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const openSession = await TableSession.findOne({ tableId: req.params.id, hotelId: req.hotelId, status: 'open' }).lean();
    if (openSession) return res.status(409).json({ message: 'Cannot delete a table with an active session. Close the session first.' });
    const table = await Table.findOneAndDelete({ _id: req.params.id, hotelId: req.hotelId });
    if (!table) return res.status(404).json({ message: 'Table not found' });
    logAudit(req, 'table.deleted', 'table', req.params.id, { number: (table as any).number });
    res.json({ message: 'Table deleted' });
  } catch (error) {
    sendError(res, 500, 'Failed to delete table', error);
  }
});

export default router;
