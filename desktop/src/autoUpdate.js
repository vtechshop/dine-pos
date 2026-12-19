'use strict';
// The app updates itself (owner, Dec 2026: "don't make me download every time").
// It checks the latest GitHub release (the same place the Download page links to) shortly after it
// opens and every few hours, downloads a newer version in the background, and installs it when
// DinePOS is closed, or straight away with DinePOS menu → "Restart to update".
// Windows and Linux (AppImage) only: a Mac app must be code-signed to update itself.
// Website changes never need this: the app shows the live site, so a refresh is enough.

const FIRST_CHECK_MS = 30_000;           // after start-up, so it never slows the first screen
const CHECK_EVERY_MS = 4 * 60 * 60_000;  // a shop PC often stays open all day

function canAutoUpdate({ isPackaged, platform, env = {} }) {
  if (!isPackaged) return false;                      // running from source (development, tests)
  if (platform === 'win32') return true;
  if (platform === 'linux') return Boolean(env.APPIMAGE); // only the AppImage can replace itself
  return false;
}

/**
 * Starts background update checks. onReady(version) runs once a newer version is downloaded.
 * Returns null where updates are not possible; otherwise { checkNow, restartNow }.
 * checkNow(report?) — report({ ok, latest, newer } | { ok: false, error }) is only for the menu item.
 */
function startAutoUpdate({ app, onReady }) {
  if (!canAutoUpdate({ isPackaged: app.isPackaged, platform: process.platform, env: process.env })) return null;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  autoUpdater.on('update-downloaded', info => onReady(info && info.version));
  // No internet or GitHub busy: stay quiet and try again at the next check.
  autoUpdater.on('error', () => {});

  const checkNow = report => autoUpdater.checkForUpdates()
    .then(r => {
      const latest = r && r.updateInfo && r.updateInfo.version;
      if (report) report({ ok: true, latest, newer: Boolean(r && r.isUpdateAvailable) });
    })
    .catch(e => { if (report) report({ ok: false, error: String((e && e.message) || e) }); });

  setTimeout(() => { void checkNow(); }, FIRST_CHECK_MS);
  const timer = setInterval(() => { void checkNow(); }, CHECK_EVERY_MS);
  if (timer.unref) timer.unref();

  return {
    checkNow,
    // Close, install quietly, and open the new version.
    restartNow: () => autoUpdater.quitAndInstall(true, true),
  };
}

module.exports = { canAutoUpdate, startAutoUpdate, FIRST_CHECK_MS, CHECK_EVERY_MS };
