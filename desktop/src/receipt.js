'use strict';
// Fast printing: turns a plain-text receipt from the DinePOS site into ESC/POS printer commands.
// No Electron imports here, so the tests can load it.
//
// A receipt is { title, lines }, each line one of:
//   { type: 'text', text, align?: 'left' | 'center' | 'right', bold?, big? }
//   { type: 'pair', left, right, bold?, big? }      left text, amount on the right
//   { type: 'rule' }                                 a dashed line
// Text must be plain printable ASCII: receipt printers' built-in fonts have no ₹ or Tamil
// letters. Anything else is refused here and the bill is printed the normal way instead.

const PAPER_COLUMNS = { 58: 32, 80: 48 };   // characters per line in the printer's normal font
const MAX_LINES = 400;
const MAX_TEXT = 300;
const PRINTABLE = /^[\x20-\x7E]*$/;

/** Checks a receipt from the page. Returns an error message, or null when it is fine. */
function checkReceipt(r) {
  if (!r || typeof r !== 'object' || !Array.isArray(r.lines) || r.lines.length === 0) return 'Nothing to print';
  if (r.lines.length > MAX_LINES) return 'Bill is too large to print';
  if (r.title !== undefined && typeof r.title !== 'string') return 'Bad bill';
  for (const l of r.lines) {
    if (!l || typeof l !== 'object') return 'Bad bill';
    const texts = l.type === 'text' ? [l.text] : l.type === 'pair' ? [l.left, l.right] : l.type === 'rule' ? [] : null;
    if (!texts) return 'Bad bill';
    for (const t of texts) if (typeof t !== 'string' || t.length > MAX_TEXT) return 'Bad bill';
    if (l.align !== undefined && !['left', 'center', 'right'].includes(l.align)) return 'Bad bill';
  }
  return null;
}

/** True when every piece of text can be printed with the printer's own font. */
function isPlainText(r) {
  return r.lines.every(l =>
    l.type === 'rule' ||
    (l.type === 'text' ? PRINTABLE.test(l.text) : PRINTABLE.test(l.left) && PRINTABLE.test(l.right)));
}

/** Breaks text into lines of at most `width` characters, at spaces where it can. */
function wrap(text, width) {
  const out = [];
  let rest = String(text).trim();
  if (!rest) return [''];
  while (rest.length > width) {
    let cut = rest.lastIndexOf(' ', width);
    if (cut <= 0) cut = width;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  out.push(rest);
  return out;
}

/** Lays a receipt out for paper `columns` wide: [{ text, align, bold, big }] one entry per printed line. */
function layoutReceipt(r, columns) {
  const out = [];
  for (const l of r.lines) {
    const bold = !!l.bold;
    // Big text is double width, so half as many characters fit; fall back to normal size if it won't.
    if (l.type === 'rule') { out.push({ text: '-'.repeat(columns), align: 'left', bold: false, big: false }); continue; }
    if (l.type === 'text') {
      const big = !!l.big && l.text.trim().length <= Math.floor(columns / 2) * 2;
      const width = big ? Math.floor(columns / 2) : columns;
      for (const t of wrap(l.text, width)) out.push({ text: t, align: l.align || 'left', bold, big });
      continue;
    }
    const left = l.left.trimEnd();          // keep the indent of item lines
    const right = l.right.trim();
    const bigWidth = Math.floor(columns / 2);
    const big = !!l.big && left.length + right.length + 1 <= bigWidth;
    const width = big ? bigWidth : columns;
    if (left.length + right.length + 1 <= width) {
      out.push({ text: left + ' '.repeat(width - left.length - right.length) + right, align: 'left', bold, big });
    } else {
      // Too long for one line: the name wraps, the amount goes right-aligned on the line after.
      for (const t of wrap(left, width)) out.push({ text: t, align: 'left', bold, big });
      if (right) out.push({ text: ' '.repeat(Math.max(0, width - right.length)) + right.slice(0, width), align: 'left', bold, big });
    }
  }
  return out;
}

const ESC = 0x1b;
const GS = 0x1d;
const ALIGN = { left: 0, center: 1, right: 2 };

/** ESC/POS bytes for the receipt on paper `paperMm` (58 or 80) wide, or null when it isn't plain text. */
function receiptBytes(r, paperMm = 58) {
  if (checkReceipt(r) || !isPlainText(r)) return null;
  const columns = PAPER_COLUMNS[paperMm] || PAPER_COLUMNS[58];
  const parts = [Buffer.from([ESC, 0x40, ESC, 0x74, 0x00])];                // reset, standard character set
  for (const line of layoutReceipt(r, columns)) {
    parts.push(Buffer.from([
      ESC, 0x61, ALIGN[line.align] ?? 0,      // alignment
      ESC, 0x45, line.bold ? 1 : 0,           // bold
      GS, 0x21, line.big ? 0x11 : 0x00,       // double width + height
    ]));
    parts.push(Buffer.from(line.text + '\n', 'ascii'));
  }
  parts.push(Buffer.from([
    ESC, 0x61, 0, ESC, 0x45, 0, GS, 0x21, 0,  // back to normal
    ESC, 0x64, 4,                             // feed past the tear bar
    GS, 0x56, 0x42, 0x00,                     // cut (printers without a cutter ignore it)
  ]));
  return Buffer.concat(parts);
}

/** The receipt as plain text (for test captures and support). */
function receiptText(r, paperMm = 58) {
  const columns = PAPER_COLUMNS[paperMm] || PAPER_COLUMNS[58];
  return layoutReceipt(r, columns).map(l => {
    const w = l.big ? Math.floor(columns / 2) : columns;
    const pad = l.align === 'center' ? Math.floor((w - l.text.length) / 2) : l.align === 'right' ? w - l.text.length : 0;
    return ' '.repeat(Math.max(0, pad)) + l.text;
  }).join('\n') + '\n';
}

module.exports = { PAPER_COLUMNS, checkReceipt, isPlainText, wrap, layoutReceipt, receiptBytes, receiptText };
