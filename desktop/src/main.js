'use strict';
// DinePOS desktop app: opens the DinePOS website in its own window and lets the
// site print bills straight to the receipt printer (no print window).

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, Menu, ipcMain, shell, dialog } = require('electron');
const { appUrl, isAppUrl, linkAction, checkPrintRequest, choosePrinter } = require('./config');

const APP = appUrl();
// Test hook: save each bill the site hands over to this folder instead of printing it.
const PRINT_CAPTURE_DIR = process.env.DINEPOS_PRINT_CAPTURE_DIR || '';
const PRINT_TIMEOUT_MS = 20_000; // a stuck print gives up so later bills are not blocked

let mainWindow = null;

// ── Saved settings (chosen receipt printer) ─────────────────────────────────
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch { return {}; }
}
function writeSettings(s) {
  try { fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); } catch { /* not fatal */ }
}

async function installedPrinters() {
  if (!mainWindow) return [];
  try { return await mainWindow.webContents.getPrintersAsync(); } catch { return []; }
}

// ── Silent printing ──────────────────────────────────────────────────────────
let printQueue = Promise.resolve();

function printHtml(html) {
  const job = printQueue.then(() => withTimeout(printNow(html), PRINT_TIMEOUT_MS));
  printQueue = job.catch(() => {});
  return job;
}

function withTimeout(promise, ms) {
  let timer;
  const late = new Promise(resolve => {
    timer = setTimeout(() => resolve({ ok: false, error: 'The printer did not respond' }), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function printNow(html) {
  if (PRINT_CAPTURE_DIR) {
    fs.mkdirSync(PRINT_CAPTURE_DIR, { recursive: true });
    const file = path.join(PRINT_CAPTURE_DIR, `bill-${Date.now()}.html`);
    fs.writeFileSync(file, html);
    return { ok: true, printer: 'capture', file };
  }
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
  });
  // If the printer never answers, still close this hidden window after the time limit
  setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, PRINT_TIMEOUT_MS + 5000);
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const deviceName = choosePrinter(readSettings().printer, await installedPrinters());
    return await new Promise(resolve => {
      win.webContents.print({ silent: true, printBackground: true, deviceName }, (ok, reason) => {
        resolve(ok ? { ok: true, printer: deviceName || 'default' } : { ok: false, error: reason || 'Printing failed' });
      });
    });
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : 'Printing failed' };
  } finally {
    // Close the hidden bill window shortly after, even if the print timed out
    setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 1000);
  }
}

ipcMain.handle('dinepos:print-html', async (event, html) => {
  // Only the DinePOS site itself may print.
  const from = event.senderFrame ? event.senderFrame.url : '';
  if (!isAppUrl(from, APP)) { console.log('[print] refused: not the DinePOS site'); return { ok: false, error: 'Not allowed' }; }
  const problem = checkPrintRequest(html);
  if (problem) { console.log(`[print] refused: ${problem}`); return { ok: false, error: problem }; }
  const result = await printHtml(html);
  console.log(`[print] ${result.ok ? 'ok' : 'failed'}: ${result.ok ? result.printer : result.error}`);
  return result;
});

ipcMain.handle('dinepos:info', async () => ({
  version: app.getVersion(),
  printer: readSettings().printer || '',
}));

// ── Menu (receipt printer choice lives here) ─────────────────────────────────
const SAMPLE_BILL = `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { margin: 2mm; } body { margin: 0; max-width: 72mm; font: 12px/1.35 'Courier New', monospace; }
  h1 { font-size: 15px; text-align: center; margin: 0 0 4px; } hr { border: 0; border-top: 1px dashed #000; }
</style></head><body><h1>DinePOS</h1><div style="text-align:center">Test print</div><hr>
<div>If you can read this, bills will print here.</div><hr><div style="text-align:center">${new Date().toLocaleString('en-IN')}</div></body></html>`;

async function buildMenu() {
  const printers = await installedPrinters();
  const saved = readSettings().printer || '';
  const current = choosePrinter(saved, printers);
  const pick = name => { writeSettings({ ...readSettings(), printer: name }); void buildMenu(); };

  const printerMenu = [
    { label: 'System default printer', type: 'radio', checked: current === '', click: () => pick('') },
    ...printers.map(p => ({
      label: p.displayName || p.name, type: 'radio', checked: current === p.name, click: () => pick(p.name),
    })),
    { type: 'separator' },
    {
      label: 'Print a test bill',
      click: async () => {
        const r = await printHtml(SAMPLE_BILL);
        if (!r.ok) dialog.showErrorBox('Test print failed', `${r.error}\n\nCheck the printer is on, connected and has paper.`);
      },
    },
    { label: 'Refresh printer list', click: () => void buildMenu() },
  ];

  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'DinePOS',
      submenu: [
        { label: 'Home', accelerator: 'Alt+Home', click: () => mainWindow && mainWindow.loadURL(APP.href) },
        { role: 'reload' },
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { role: 'togglefullscreen' },
        ...(process.platform === 'darwin' ? [] : [{ type: 'separator' }, { role: 'quit', label: 'Exit' }]),
      ],
    },
    { role: 'editMenu' },
    { label: 'Receipt printer', submenu: printerMenu },
    {
      label: 'Help',
      submenu: [
        { label: `DinePOS desktop ${app.getVersion()}`, enabled: false },
        { label: 'Developer tools (for support)', accelerator: 'CmdOrCtrl+Shift+I', click: () => mainWindow && mainWindow.webContents.toggleDevTools() },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── Window ───────────────────────────────────────────────────────────────────
const OFFLINE_PAGE = url => 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="refresh" content="15;url=${url}"><title>DinePOS</title><style>
body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f4efe9;color:#2b1d14}
div{text-align:center} a{display:inline-block;margin-top:16px;padding:10px 22px;border-radius:10px;background:#7a4e2d;color:#fff;text-decoration:none;font-weight:600}
</style></head><body><div><h2>Can't reach DinePOS</h2><p>Check the internet connection. Trying again in 15 seconds…</p><a href="${url}">Try again now</a></div></body></html>`);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: 'DinePOS',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: '#f4efe9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.once('ready-to-show', () => { mainWindow.maximize(); mainWindow.show(); });

  // Links: DinePOS pages stay in the app; other sites open in the normal browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const act = linkAction(url, APP);
    if (act === 'app') return { action: 'allow' };
    if (act === 'external') void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('data:text/html')) return;
    const act = linkAction(url, APP);
    if (act === 'app') return;
    e.preventDefault();
    if (act === 'external') void shell.openExternal(url);
  });
  mainWindow.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && isAppUrl(url, APP)) void mainWindow.loadURL(OFFLINE_PAGE(APP.href));
  });
  mainWindow.webContents.on('render-process-gone', () => { if (mainWindow) void mainWindow.loadURL(APP.href); });
  mainWindow.on('closed', () => { mainWindow = null; });

  void mainWindow.loadURL(APP.href);
  void buildMenu();
}

// Only one copy of the app at a time; a second launch brings the window forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.whenReady().then(() => {
    // The site may only use the camera (barcode scanning) and notifications.
    const { session } = require('electron');
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
      const fromApp = isAppUrl(details.requestingUrl || wc.getURL(), APP);
      cb(fromApp && ['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
    });
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
