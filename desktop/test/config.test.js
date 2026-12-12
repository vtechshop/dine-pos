'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { appUrl, isAppUrl, linkAction, checkPrintRequest, choosePrinter, DEFAULT_APP_URL, MAX_HTML_BYTES } = require('../src/config');

test('opens the live DinePOS cashier page by default', () => {
  assert.strictEqual(appUrl({}).href, DEFAULT_APP_URL);
  assert.strictEqual(appUrl({ DINEPOS_URL: 'http://127.0.0.1:4600/cashier' }).origin, 'http://127.0.0.1:4600');
  assert.throws(() => appUrl({ DINEPOS_URL: 'file:///c:/x.html' }));
  assert.throws(() => appUrl({ DINEPOS_URL: 'not a url' }));
});

test('only the DinePOS site counts as the app', () => {
  const app = appUrl({});
  assert.ok(isAppUrl('https://web.dinepos.happya.in/orders', app));
  assert.ok(!isAppUrl('https://web.dinepos.happya.in.evil.example/x', app));
  assert.ok(!isAppUrl('http://web.dinepos.happya.in/x', app));
  assert.ok(!isAppUrl('data:text/html,hi', app));
});

test('links: DinePOS stays inside, other sites go to the browser, odd schemes are blocked', () => {
  const app = appUrl({});
  assert.strictEqual(linkAction('https://web.dinepos.happya.in/reports', app), 'app');
  assert.strictEqual(linkAction('about:blank', app), 'app');
  assert.strictEqual(linkAction('https://wa.me/911234567890', app), 'external');
  assert.strictEqual(linkAction('mailto:help@example.com', app), 'external');
  assert.strictEqual(linkAction('file:///C:/Windows/system.ini', app), 'block');
  assert.strictEqual(linkAction('javascript:alert(1)', app), 'block');
});

test('print requests must be a non-empty bill of sensible size', () => {
  assert.strictEqual(checkPrintRequest('<p>bill</p>'), null);
  assert.ok(checkPrintRequest(''));
  assert.ok(checkPrintRequest(42));
  assert.ok(checkPrintRequest('x'.repeat(MAX_HTML_BYTES + 1)));
});

test('uses the saved printer only while it is still installed', () => {
  const installed = [{ name: 'POS58 Printer(2)' }, { name: 'Microsoft Print to PDF' }];
  assert.strictEqual(choosePrinter('POS58 Printer(2)', installed), 'POS58 Printer(2)');
  assert.strictEqual(choosePrinter('Old Printer', installed), '');
  assert.strictEqual(choosePrinter('', installed), '');
  assert.strictEqual(choosePrinter(undefined, []), '');
});
