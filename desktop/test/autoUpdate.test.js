'use strict';
// Owner (Dec 2026): "don't make me download every time … only make me refresh".
// The app updates itself from the latest GitHub release (desktop/src/autoUpdate.js).
// main.js needs Electron to run, so the wiring is checked in its source.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { canAutoUpdate, FIRST_CHECK_MS, CHECK_EVERY_MS } = require('../src/autoUpdate');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const pkg = require('../package.json');
const workflow = fs.readFileSync(path.join(root, '..', '.github', 'workflows', 'desktop-release.yml'), 'utf8');

test('self-update only in the installed app on Windows, or the Linux AppImage', () => {
  assert.equal(canAutoUpdate({ isPackaged: true, platform: 'win32' }), true);
  assert.equal(canAutoUpdate({ isPackaged: false, platform: 'win32' }), false); // running from source
  assert.equal(canAutoUpdate({ isPackaged: true, platform: 'darwin' }), false); // unsigned Mac cannot
  assert.equal(canAutoUpdate({ isPackaged: true, platform: 'linux', env: {} }), false);
  assert.equal(canAutoUpdate({ isPackaged: true, platform: 'linux', env: { APPIMAGE: '/x/DinePOS.AppImage' } }), true);
});

test('checks start after the window is up and repeat during the day', () => {
  assert.ok(FIRST_CHECK_MS >= 10_000, 'never during start-up');
  assert.ok(CHECK_EVERY_MS <= 6 * 60 * 60_000);
});

test('updates come from the latest GitHub release over https (same place as the Download page)', () => {
  assert.deepEqual(pkg.build.publish, [{ provider: 'generic', url: 'https://github.com/vtechshop/dine-pos/releases/latest/download' }]);
  assert.ok(pkg.dependencies && pkg.dependencies['electron-updater'], 'electron-updater is a runtime dependency');
});

test('the release publishes the update files, and fails without them', () => {
  for (const f of ['desktop/dist/latest.yml', 'desktop/dist/latest-linux.yml', 'desktop/dist/DinePOS-Setup.exe.blockmap']) {
    assert.ok(workflow.includes(f), `${f} is kept as a build artifact`);
  }
  assert.match(workflow, /for f in latest\.yml latest-linux\.yml DinePOS-Setup\.exe\.blockmap/);
});

test('main.js starts the updater after the window and offers Restart to update', () => {
  assert.match(main, /createWindow\(\);\r?\n\s+updater = startAutoUpdate\(\{/);
  assert.match(main, /Restart to update \(version \$\{updateReady\}\)/);
  assert.match(main, /updater\.restartNow\(\)/);
  assert.match(main, /label: 'Check for updates'/);
});

test('installs quietly: download in the background, install on close', () => {
  const src = fs.readFileSync(path.join(root, 'src', 'autoUpdate.js'), 'utf8');
  assert.match(src, /autoUpdater\.autoDownload = true/);
  assert.match(src, /autoUpdater\.autoInstallOnAppQuit = true/);
  assert.match(src, /quitAndInstall\(true, true\)/);
  assert.match(src, /autoUpdater\.on\('error', \(\) => \{\}\)/, 'no pop-ups when offline');
});
