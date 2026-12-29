/**
 * Owner (28 Dec 2026): "ipo kaasu pay panale table free aguthu, apdi aaga kudathu — let the waiter
 * do that manually." Paying no longer frees a table; staff free it by hand (with a warning when a
 * bill is still unpaid).
 */
import { isSameTable, keepsTableBusy, amountDue, FREE_BY_HAND_SINCE } from '../../src/utils/tableBusy';

const after  = (min: number) => new Date(FREE_BY_HAND_SINCE.getTime() + min * 60_000);
const table  = (extra: Record<string, unknown> = {}) => ({ _id: 't1', number: 7, name: '', status: 'available', freedAt: null, ...extra });

describe('Table stays busy until freed by hand', () => {
  it('TF-1: a paid order keeps its table busy', () => {
    expect(keepsTableBusy({ status: 'completed', createdAt: after(1), completedAt: after(20) }, table())).toBe(true);
  });

  it('TF-2: after the table is freed, its earlier orders (paid or not) no longer count', () => {
    const t = table({ freedAt: after(30) });
    expect(keepsTableBusy({ status: 'completed', createdAt: after(1), completedAt: after(20) }, t)).toBe(false);
    expect(keepsTableBusy({ status: 'served', createdAt: after(1) }, t)).toBe(false);
    expect(keepsTableBusy({ status: 'pending', createdAt: after(31) }, t)).toBe(true);
  });

  it('TF-3: cancelled and rejected orders never keep a table busy', () => {
    expect(keepsTableBusy({ status: 'cancelled', createdAt: after(1) }, table())).toBe(false);
    expect(keepsTableBusy({ status: 'rejected', createdAt: after(1) }, table())).toBe(false);
  });

  it('TF-4: orders paid before the change keep the old rule (table not stuck busy at go-live)', () => {
    expect(keepsTableBusy({ status: 'completed', createdAt: after(-60), completedAt: after(-30) }, table())).toBe(false);
  });

  it('TF-5: open orders keep the table busy as before', () => {
    for (const status of ['payment_pending', 'pending', 'preparing', 'ready', 'served']) {
      expect(keepsTableBusy({ status, createdAt: after(1) }, table())).toBe(true);
    }
  });

  it('TF-6: orders find their table however it is written', () => {
    const t = table({ number: 6, name: 'Window' });
    for (const s of ['6', 'T6', 't 6', 'Table 6', 'table #06', 'Window']) expect(isSameTable(s, t)).toBe(true);
    for (const s of ['16', 'T60', '', 'Door']) expect(isSameTable(s, t)).toBe(false);
  });

  it('TF-7: what is still owed (paise exact; paid at the counter owes nothing)', () => {
    expect(amountDue({ grandTotal: 450.5, amountSettled: 100.25 })).toBe(350.25);
    expect(amountDue({ grandTotal: 450.5, paymentTime: new Date() })).toBe(0);
    expect(amountDue({ grandTotal: 100, amountSettled: 120 })).toBe(0);
  });
});
