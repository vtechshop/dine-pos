'use strict';
// Fast printing (Dec 2026): on a shop PC with McAfee each bill took ~30 s through the browser's
// print system. Bills now go to the printer as plain text (ESC/POS) in about a second.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { checkReceipt, isPlainText, wrap, layoutReceipt, receiptBytes, receiptText } = require('../src/receipt');

const bill = {
  title: 'Bill ORD-1',
  lines: [
    { type: 'text', text: 'MALU HOTEL', align: 'center', bold: true, big: true },
    { type: 'rule' },
    { type: 'text', text: 'Black Coffee (Hot)' },
    { type: 'pair', left: '  1 x Rs.21.00', right: 'Rs.21.00' },
    { type: 'pair', left: 'TOTAL', right: 'Rs.42.00', bold: true, big: true },
    { type: 'text', text: '[ PAID - UPI ]', align: 'center', bold: true },
  ],
};

test('58 mm layout: 32 characters a line, amounts right-aligned, big text half as wide', () => {
  const out = layoutReceipt(bill, 32);
  assert.strictEqual(out[1].text, '-'.repeat(32));
  assert.strictEqual(out[3].text, '  1 x Rs.21.00' + ' '.repeat(10) + 'Rs.21.00');
  assert.strictEqual(out[3].text.length, 32);
  assert.deepStrictEqual(out[4], { text: 'TOTAL' + ' '.repeat(3) + 'Rs.42.00', align: 'left', bold: true, big: true });
  assert.strictEqual(out[4].text.length, 16);
});

test('80 mm layout uses 48 characters', () => {
  assert.strictEqual(layoutReceipt(bill, 48)[1].text.length, 48);
});

test('long names wrap at spaces; a pair too long for one line puts the amount on the next', () => {
  assert.deepStrictEqual(wrap('Chicken Chettinad Special Biryani Family Pack', 20), ['Chicken Chettinad', 'Special Biryani', 'Family Pack']);
  const out = layoutReceipt({ lines: [{ type: 'pair', left: 'Discount at payment for loyal guest', right: '-Rs.100.00' }] }, 32);
  assert.strictEqual(out.length, 3);
  assert.ok(out[2].text.endsWith('-Rs.100.00') && out[2].text.length === 32);
});

test('big text that would not fit is printed normal size instead of being cut', () => {
  const out = layoutReceipt({ lines: [{ type: 'pair', left: 'TO PAY', right: 'Rs.1,23,45,678.00', big: true }] }, 32);
  assert.strictEqual(out[0].big, false);
});

test('ESC/POS bytes: reset first, bold/double size set, paper fed and cut at the end', () => {
  const b = receiptBytes(bill, 58);
  assert.deepStrictEqual([...b.subarray(0, 5)], [0x1b, 0x40, 0x1b, 0x74, 0x00]);
  assert.ok(b.includes(Buffer.from([0x1d, 0x21, 0x11])), 'double size used');
  assert.ok(b.includes(Buffer.from('MALU HOTEL\n')));
  assert.deepStrictEqual([...b.subarray(-4)], [0x1d, 0x56, 0x42, 0x00]);
});

test('text the printer font cannot show (₹, Tamil) is refused so the bill prints the normal way', () => {
  const rupee = { lines: [{ type: 'pair', left: 'TOTAL', right: '₹42.00' }] };
  const tamil = { lines: [{ type: 'text', text: 'மசாலா தோசை' }] };
  assert.strictEqual(isPlainText(rupee), false);
  assert.strictEqual(receiptBytes(rupee), null);
  assert.strictEqual(receiptBytes(tamil), null);
});

test('bad requests from the page are refused', () => {
  assert.ok(checkReceipt(null));
  assert.ok(checkReceipt({ lines: [] }));
  assert.ok(checkReceipt({ lines: [{ type: 'image', src: 'x' }] }));
  assert.ok(checkReceipt({ lines: [{ type: 'text', text: 5 }] }));
  assert.ok(checkReceipt({ lines: [{ type: 'text', text: 'x'.repeat(301) }] }));
  assert.ok(checkReceipt({ lines: Array(401).fill({ type: 'rule' }) }));
  assert.strictEqual(checkReceipt(bill), null);
});

test('text copy for captures matches the printed layout', () => {
  const t = receiptText(bill, 58).split('\n');
  assert.strictEqual(t[0], '   MALU HOTEL');            // centred in 16 big columns
  assert.strictEqual(t[3], '  1 x Rs.21.00          Rs.21.00');
});

// main.js and rawPrint.js need Electron / Windows to run, so these check their source.
const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
const raw = fs.readFileSync(path.join(__dirname, '..', 'src', 'rawPrint.js'), 'utf8');
const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');

test('only the DinePOS site may fast-print, and the receipt is checked first', () => {
  const h = main.match(/ipcMain\.handle\('dinepos:print-receipt'[\s\S]*?\n\}\);/);
  assert.ok(h, 'handler present');
  assert.match(h[0], /isAppUrl\(from, APP\)/);
  assert.match(h[0], /checkReceipt\(receipt\)/);
  assert.match(preload, /printReceipt: receipt => ipcRenderer\.invoke\('dinepos:print-receipt', receipt\)/);
});

test('a bill that may already be in the print queue is never printed a second way', () => {
  assert.match(main, /fallback: !r\.maybePrinted/);
  assert.match(raw, /timedOut: true, maybePrinted: true/);
});

test('raw printing: hidden window, no shell, Windows PowerShell by full path, RAW data type', () => {
  assert.match(raw, /windowsHide: true/);
  assert.doesNotMatch(raw, /shell:\s*true/);
  assert.match(raw, /System32', 'WindowsPowerShell', 'v1\.0', 'powershell\.exe'/);
  assert.match(raw, /pDataType = "RAW"/);
  // the bill and printer name go through stdin, never the command line
  assert.match(raw, /child\.stdin\.end\(JSON\.stringify/);
});

test("fast printing doesn't ask for the printer list (that starts a slow browser print helper)", () => {
  const fn = main.match(/async function printReceiptNow[\s\S]*?\n\}/);
  assert.ok(fn, 'printReceiptNow present');
  assert.doesNotMatch(fn[0], /installedPrinters\(|getPrintersAsync/);
  // the sender itself falls back to the Windows default when the chosen printer is gone
  assert.match(raw, /-not \[DinePosRaw\]::Exists\(\$printer\)/);
});
