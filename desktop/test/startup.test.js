'use strict';
// Regression (Dec 2026): on a shop PC with McAfee the app took ~54 s before its window could
// load, because the antivirus scans the app each time it starts a helper program. The app now
// runs the graphics and network parts in-process on Windows (2 fewer helpers, ~25 s faster).
// main.js needs Electron to run, so this checks its source instead.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');

test('Windows start runs GPU and network in-process (fewer helper programs to scan)', () => {
  const block = src.match(/if \(process\.platform === 'win32'\) \{([\s\S]*?)\n\}/);
  assert.ok(block, 'win32 start-up block present');
  assert.match(block[1], /appendSwitch\('in-process-gpu'\)/);
  assert.match(block[1], /appendSwitch\('enable-features', 'NetworkServiceInProcess2'\)/);
});

test('the switches are set before the app is ready (top level, ahead of whenReady)', () => {
  assert.ok(src.indexOf("appendSwitch('in-process-gpu')") < src.indexOf('app.whenReady('));
});

// Regression (Dec 2026, 1.0.3): with in-process GPU the main window stayed completely black on
// the shop PC; the same build with GPU drawing turned off showed the login page.
test('Windows start turns off GPU drawing (black window with in-process GPU)', () => {
  const block = src.match(/if \(process\.platform === 'win32'\) \{([\s\S]*?)\n\}/);
  assert.match(block[1], /app\.disableHardwareAcceleration\(\)/);
  assert.ok(src.indexOf('app.disableHardwareAcceleration()') < src.indexOf('app.whenReady('));
});

test('web pages keep their sandbox (no-sandbox switches are never added)', () => {
  assert.doesNotMatch(src, /appendSwitch\('no-sandbox'\)|disable-gpu-sandbox|sandbox:\s*false/);
});
