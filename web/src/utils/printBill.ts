/**
 * Print a bill from the browser (80 mm receipt layout) through the printer the PC
 * has installed. Works for any order, paid or not — the print server only prints
 * receipts at payment time, so this covers bills before payment and re-prints.
 */

export interface PrintableBill {
  orderNumber: string;
  createdAt: string;
  customerName?: string;
  tableNumber?: string;
  isParcel?: boolean;
  items: {
    productName: string; quantity: number; price: number; total: number;
    // Batch 3: what was actually ordered on this line
    variantName?: string;
    selectedModifiers?: { modifierOptionName: string; modifierPrice?: number }[];
    notes?: string;
  }[];
  subtotal: number;
  taxTotal: number;
  discountAmount?: number;
  // Batch 3 (3A): every amount that takes the bill from subtotal + tax to what is payable, so
  // the printed lines add up exactly (they were missing, so a coupon / voucher bill didn't add up).
  couponDiscount?: number;
  loyaltyDiscount?: number;
  paymentDiscount?: number;     // discount given at payment
  giftVoucherAmount?: number;   // tender (prepaid), not a discount
  walletAmount?: number;        // tender (prepaid), not a discount
  deliveryFee?: number;
  amountSettled?: number;       // paid so far (payment ledger)
  grandTotal: number;
  paymentMethod?: string | null;
  status: string;
  /** Set when paid at the counter before the order is closed */
  paymentTime?: string | null;
}

export interface BillHeader {
  hotelName?: string;
  address?: string;
  phone?: string;
  gstNumber?: string;
  footerText?: string;
  currencySymbol?: string;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function billHtml(bill: PrintableBill, h: BillHeader): string {
  const sym = h.currencySymbol ?? '₹';
  const money = (n: number) => `${sym}${(Math.round(n * 100) / 100).toFixed(2)}`;
  const when = new Date(bill.createdAt).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const paid = bill.status === 'completed' || !!bill.paymentTime;
  const tenders   = (bill.giftVoucherAmount || 0) + (bill.walletAmount || 0);
  const billValue = bill.grandTotal + tenders;                 // what the food cost after discounts
  const settled   = bill.amountSettled || 0;
  const partPaid  = !paid && settled > 0.005 && settled < bill.grandTotal - 0.005;
  const where = bill.isParcel ? 'Takeaway' : bill.tableNumber ? `Table ${bill.tableNumber}` : '';

  const rows = bill.items.map(i => `
    <tr><td colspan="3">${esc(i.productName)}${i.variantName ? ` (${esc(i.variantName)})` : ''}</td></tr>
    ${(i.selectedModifiers ?? []).map(m => `<tr class="sub"><td colspan="3">+ ${esc(m.modifierOptionName)}${m.modifierPrice ? ` ${money(m.modifierPrice)}` : ''}</td></tr>`).join('')}
    ${i.notes ? `<tr class="sub"><td colspan="3">Note: ${esc(i.notes)}</td></tr>` : ''}
    <tr class="sub"><td>${i.quantity} × ${money(i.price)}</td><td></td><td class="r">${money(i.total)}</td></tr>`).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>Bill ${esc(bill.orderNumber)}</title>
<style>
  /* No fixed paper size: the bill takes the selected printer's own roll width, so it fits 58 mm (2")
     printers as well as 80 mm (3") ones. It never grows wider than an 80 mm roll on bigger paper. */
  @page { margin: 2mm; }
  * { box-sizing: border-box; }
  body { margin: 0; width: 100%; max-width: 72mm; font: 12px/1.35 'Courier New', monospace; color: #000; }
  .c { text-align: center; } .r { text-align: right; white-space: nowrap; padding-left: 4px; } .b { font-weight: bold; }
  h1 { font-size: 15px; margin: 0 0 2px; text-align: center; }
  .muted { font-size: 11px; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; }
  tr.sub td { font-size: 11px; }
  .total td { font-size: 14px; font-weight: bold; padding-top: 3px; }
  .tag { display: inline-block; border: 1px solid #000; padding: 1px 6px; margin-top: 4px; font-weight: bold; }
  /* 58 mm rolls print about 48 mm wide: slightly smaller text so names and amounts fit */
  @media print and (max-width: 56mm) {
    body { font-size: 11px; } h1 { font-size: 13px; } tr.sub td, .muted { font-size: 10px; } .total td { font-size: 12px; }
  }
</style></head><body>
  <h1>${esc(h.hotelName || 'Bill')}</h1>
  ${h.address ? `<div class="c muted">${esc(h.address)}</div>` : ''}
  ${h.phone ? `<div class="c muted">Ph: ${esc(h.phone)}</div>` : ''}
  ${h.gstNumber ? `<div class="c muted">GSTIN: ${esc(h.gstNumber)}</div>` : ''}
  <hr>
  <div>Bill: <span class="b">${esc(bill.orderNumber)}</span></div>
  <div>${esc(when)}</div>
  ${where ? `<div>${esc(where)}</div>` : ''}
  ${bill.customerName ? `<div>Customer: ${esc(bill.customerName)}</div>` : ''}
  <hr>
  <table>${rows}</table>
  <hr>
  <table>
    <tr><td>Subtotal</td><td class="r">${money(bill.subtotal)}</td></tr>
    <tr><td>Tax</td><td class="r">${money(bill.taxTotal)}</td></tr>
    ${bill.discountAmount ? `<tr><td>Discount</td><td class="r">-${money(bill.discountAmount)}</td></tr>` : ''}
    ${bill.couponDiscount ? `<tr><td>Coupon</td><td class="r">-${money(bill.couponDiscount)}</td></tr>` : ''}
    ${bill.loyaltyDiscount ? `<tr><td>Loyalty</td><td class="r">-${money(bill.loyaltyDiscount)}</td></tr>` : ''}
    ${bill.paymentDiscount ? `<tr><td>Discount at payment</td><td class="r">-${money(bill.paymentDiscount)}</td></tr>` : ''}
    ${bill.deliveryFee ? `<tr><td>Delivery</td><td class="r">${money(bill.deliveryFee)}</td></tr>` : ''}
    ${tenders > 0 ? `<tr><td>Bill total</td><td class="r">${money(billValue)}</td></tr>` : ''}
    ${bill.giftVoucherAmount ? `<tr><td>Gift voucher</td><td class="r">-${money(bill.giftVoucherAmount)}</td></tr>` : ''}
    ${bill.walletAmount ? `<tr><td>Wallet</td><td class="r">-${money(bill.walletAmount)}</td></tr>` : ''}
    <tr class="total"><td>${tenders > 0 ? 'TO PAY' : 'TOTAL'}</td><td class="r">${money(bill.grandTotal)}</td></tr>
    ${partPaid ? `<tr><td>Paid</td><td class="r">${money(settled)}</td></tr><tr class="b"><td>Balance due</td><td class="r">${money(bill.grandTotal - settled)}</td></tr>` : ''}
  </table>
  <div class="c"><span class="tag">${paid ? `PAID${bill.paymentMethod ? ' · ' + esc(String(bill.paymentMethod).toUpperCase()) : ''}` : 'NOT PAID'}</span></div>
  <hr>
  <div class="c muted">${esc(h.footerText || 'Thank you! Visit again.')}</div>
</body></html>`;
}

// ── Plain-text receipt (desktop app fast printing) ──────────────────────────
// The desktop app (1.0.3+) prints this as plain text straight to the receipt printer in about a
// second. The printer's own font has no ₹, so amounts read "Rs."; a bill with other letters the
// font can't show (Tamil, etc.) is refused there and printed the normal way instead.

export type ReceiptLine =
  | { type: 'text'; text: string; align?: 'left' | 'center' | 'right'; bold?: boolean; big?: boolean }
  | { type: 'pair'; left: string; right: string; bold?: boolean; big?: boolean }
  | { type: 'rule' };
export interface Receipt { title: string; lines: ReceiptLine[] }

/** Typographic characters the printer font lacks, swapped for plain ones. */
const plain = (s: unknown) => String(s ?? '')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/[–—−]/g, '-').replace(/×/g, 'x').replace(/·/g, '-')
  .replace(/…/g, '...').replace(/[ \t\r\n]+/g, ' ').trim();

export function billReceipt(bill: PrintableBill, h: BillHeader): Receipt {
  const sym = (h.currencySymbol ?? '₹') === '₹' ? 'Rs.' : plain(h.currencySymbol);
  const money = (n: number) => `${sym}${(Math.round(n * 100) / 100).toFixed(2)}`;
  const when = new Date(bill.createdAt).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const paid = bill.status === 'completed' || !!bill.paymentTime;
  const tenders   = (bill.giftVoucherAmount || 0) + (bill.walletAmount || 0);
  const settled   = bill.amountSettled || 0;
  const partPaid  = !paid && settled > 0.005 && settled < bill.grandTotal - 0.005;
  const where = bill.isParcel ? 'Takeaway' : bill.tableNumber ? `Table ${bill.tableNumber}` : '';

  const L: ReceiptLine[] = [];
  const indented = (s: string) => (/^ */.exec(s)?.[0] ?? '') + plain(s);    // keeps the indent of item lines
  const text = (t: string, o: Omit<Extract<ReceiptLine, { type: 'text' }>, 'type' | 'text'> = {}) => L.push({ type: 'text', text: indented(t), ...o });
  const pair = (l: string, r: string, o: { bold?: boolean; big?: boolean } = {}) => L.push({ type: 'pair', left: indented(l), right: plain(r), ...o });
  const rule = () => L.push({ type: 'rule' });

  text(h.hotelName || 'Bill', { align: 'center', bold: true, big: true });
  if (h.address)   text(h.address, { align: 'center' });
  if (h.phone)     text(`Ph: ${h.phone}`, { align: 'center' });
  if (h.gstNumber) text(`GSTIN: ${h.gstNumber}`, { align: 'center' });
  rule();
  text(`Bill: ${bill.orderNumber}`);
  text(when);
  if (where) text(where);
  if (bill.customerName) text(`Customer: ${bill.customerName}`);
  rule();
  for (const i of bill.items) {
    text(`${i.productName}${i.variantName ? ` (${i.variantName})` : ''}`);
    for (const m of i.selectedModifiers ?? []) text(`  + ${m.modifierOptionName}${m.modifierPrice ? ` ${money(m.modifierPrice)}` : ''}`);
    if (i.notes) text(`  Note: ${i.notes}`);
    pair(`  ${i.quantity} x ${money(i.price)}`, money(i.total));
  }
  rule();
  pair('Subtotal', money(bill.subtotal));
  pair('Tax', money(bill.taxTotal));
  if (bill.discountAmount)    pair('Discount', `-${money(bill.discountAmount)}`);
  if (bill.couponDiscount)    pair('Coupon', `-${money(bill.couponDiscount)}`);
  if (bill.loyaltyDiscount)   pair('Loyalty', `-${money(bill.loyaltyDiscount)}`);
  if (bill.paymentDiscount)   pair('Discount at payment', `-${money(bill.paymentDiscount)}`);
  if (bill.deliveryFee)       pair('Delivery', money(bill.deliveryFee));
  if (tenders > 0)            pair('Bill total', money(bill.grandTotal + tenders));
  if (bill.giftVoucherAmount) pair('Gift voucher', `-${money(bill.giftVoucherAmount)}`);
  if (bill.walletAmount)      pair('Wallet', `-${money(bill.walletAmount)}`);
  pair(tenders > 0 ? 'TO PAY' : 'TOTAL', money(bill.grandTotal), { bold: true, big: true });
  if (partPaid) {
    pair('Paid', money(settled));
    pair('Balance due', money(bill.grandTotal - settled), { bold: true });
  }
  text(paid ? `[ PAID${bill.paymentMethod ? ' - ' + String(bill.paymentMethod).toUpperCase() : ''} ]` : '[ NOT PAID ]', { align: 'center', bold: true });
  rule();
  text(h.footerText || 'Thank you! Visit again.', { align: 'center' });
  return { title: plain(`Bill ${bill.orderNumber}`), lines: L };
}

type DesktopResult = { ok: boolean; fallback?: boolean; error?: string };

/** The DinePOS desktop app (Windows / Mac) adds this to the page; plain browsers don't have it. */
interface DineposDesktop {
  isDesktop: true;
  printHtml(html: string): Promise<DesktopResult>;
  /** Desktop app 1.0.3 and later */
  printReceipt?(receipt: Receipt): Promise<DesktopResult>;
}

export function desktopApp(): DineposDesktop | null {
  const d = (globalThis as { dineposDesktop?: Partial<DineposDesktop> }).dineposDesktop;
  return d && d.isDesktop === true && typeof d.printHtml === 'function' ? (d as DineposDesktop) : null;
}

/**
 * Prints this bill. In the DinePOS desktop app it goes straight to the receipt printer
 * (no print window); in a browser — or if the desktop print fails — the print window opens.
 */
export function printBill(bill: PrintableBill, header: BillHeader): void {
  const html = billHtml(bill, header);
  const desk = desktopApp();
  if (desk) {
    const viaHtml = () => desk.printHtml(html)
      .then(r => { if (!r || !r.ok) printInFrame(html); })
      .catch(() => printInFrame(html));
    if (typeof desk.printReceipt !== 'function') { void viaHtml(); return; }
    // Fast plain-text printing first; the normal print only when the app says to (never both,
    // so a bill is not printed twice).
    desk.printReceipt(billReceipt(bill, header))
      .then(
        r => {
          if (r && r.ok) return;
          if (r && r.fallback) { void viaHtml(); return; }
          printInFrame(html);           // may or may not have printed: let the person decide
        },
        () => { void viaHtml(); },      // the request never reached the app
      );
    return;
  }
  printInFrame(html);
}

/** Opens the system print dialog for this bill (hidden iframe, so no pop-up blockers). */
function printInFrame(html: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);
  const doc = frame.contentWindow?.document;
  if (!doc) { frame.remove(); return; }
  doc.open();
  doc.write(html);
  doc.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow!.onafterprint = done;
  setTimeout(() => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    // Some browsers don't fire afterprint for iframes — clean up anyway
    setTimeout(() => frame.remove(), 60_000);
  }, 50);
}
