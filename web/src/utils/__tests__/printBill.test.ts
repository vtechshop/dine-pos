import { describe, it, expect, vi, afterEach } from 'vitest';
import { billHtml, printBill, desktopApp, type PrintableBill } from '../printBill';

const bill: PrintableBill = {
  orderNumber: 'ORD-20261029-002',
  createdAt: '2026-10-29T10:00:00.000Z',
  customerName: '<b>zxvcv</b>',
  isParcel: true,
  items: [{ productName: 'Blueberry Shake', quantity: 1, price: 99, total: 99 }],
  subtotal: 99, taxTotal: 4.95, grandTotal: 104,
  paymentMethod: null, status: 'pending',
};

describe('billHtml', () => {
  it('lists items and totals and marks an unpaid bill', () => {
    const html = billHtml(bill, { hotelName: 'Malu Hotel', gstNumber: '33ABCDE1234F1Z5', currencySymbol: '₹' });
    expect(html).toContain('Malu Hotel');
    expect(html).toContain('GSTIN: 33ABCDE1234F1Z5');
    expect(html).toContain('ORD-20261029-002');
    expect(html).toContain('Blueberry Shake');
    expect(html).toContain('1 × ₹99.00');
    expect(html).toContain('₹104.00');
    expect(html).toContain('Takeaway');
    expect(html).toContain('NOT PAID');
  });

  it("fits the printer's own roll: no fixed 80 mm page, so 58 mm printers (POS58) don't cut off the prices", () => {
    const html = billHtml(bill, {});
    expect(html).not.toMatch(/@page\s*\{[^}]*size:/);      // the old "size: 80mm auto" forced 80 mm paper
    expect(html).toContain('max-width: 72mm');             // still no wider than an 80 mm roll on big paper
    expect(html).toMatch(/\.r \{[^}]*white-space: nowrap/); // amounts never break across lines
    expect(html).toContain('@media print and (max-width: 56mm)');   // slightly smaller text on 58 mm rolls
  });

  it('marks a paid bill with its payment method', () => {
    expect(billHtml({ ...bill, status: 'completed', paymentMethod: 'upi' }, {})).toContain('PAID · UPI');
  });

  it('marks an order paid at the counter (still in the kitchen) as paid', () => {
    expect(billHtml({ ...bill, status: 'preparing', paymentMethod: 'cash', paymentTime: '2026-10-31T10:00:00Z' }, {})).toContain('PAID · CASH');
  });

  it('escapes text so names cannot inject HTML', () => {
    const html = billHtml(bill, { hotelName: 'A & B <Cafe>' });
    expect(html).toContain('&lt;b&gt;zxvcv&lt;/b&gt;');
    expect(html).toContain('A &amp; B &lt;Cafe&gt;');
    expect(html).not.toContain('<b>zxvcv</b>');
  });
});

// Owner request (Dec 2026): bills should print straight away without Chrome's print window.
// The DinePOS desktop app (Windows / Mac) offers window.dineposDesktop.printHtml for that.
describe('printBill in the DinePOS desktop app', () => {
  /** A stand-in for the browser page: records whether the print window (iframe print) was used. */
  function fakePage() {
    const printed: string[] = [];
    const frame = {
      style: {}, setAttribute: () => {}, remove: () => {},
      contentWindow: {
        document: { open: () => {}, write: (h: string) => printed.push(h), close: () => {} },
        focus: () => {}, print: vi.fn(), onafterprint: null as unknown,
      },
    };
    vi.stubGlobal('document', { createElement: () => frame, body: { appendChild: () => {} } });
    return { printed, frame };
  }
  const flush = () => new Promise(r => setTimeout(r, 120));

  afterEach(() => { vi.unstubAllGlobals(); });

  it('is not detected in a normal browser', () => {
    expect(desktopApp()).toBeNull();
    vi.stubGlobal('dineposDesktop', { isDesktop: true });            // no print function → not the app
    expect(desktopApp()).toBeNull();
  });

  it('sends the bill straight to the desktop app — no print window', async () => {
    const page = fakePage();
    const printHtml = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('dineposDesktop', { isDesktop: true, printHtml });
    printBill(bill, { hotelName: 'Malu Hotel' });
    await flush();
    expect(printHtml).toHaveBeenCalledTimes(1);
    expect(printHtml.mock.calls[0][0]).toContain('ORD-20261029-002');
    expect(printHtml.mock.calls[0][0]).toContain('Malu Hotel');
    expect(page.frame.contentWindow.print).not.toHaveBeenCalled();
  });

  it('falls back to the print window if the desktop print fails, so the cashier is never stuck', async () => {
    const page = fakePage();
    vi.stubGlobal('dineposDesktop', { isDesktop: true, printHtml: vi.fn().mockResolvedValue({ ok: false, error: 'Printer offline' }) });
    printBill(bill, {});
    await flush();
    expect(page.printed[0]).toContain('ORD-20261029-002');
    expect(page.frame.contentWindow.print).toHaveBeenCalledTimes(1);

    const page2 = fakePage();
    vi.stubGlobal('dineposDesktop', { isDesktop: true, printHtml: vi.fn().mockRejectedValue(new Error('gone')) });
    printBill(bill, {});
    await flush();
    expect(page2.frame.contentWindow.print).toHaveBeenCalledTimes(1);
  });

  it('in a normal browser it opens the print window as before', async () => {
    const page = fakePage();
    printBill(bill, {});
    await flush();
    expect(page.frame.contentWindow.print).toHaveBeenCalledTimes(1);
  });
});
