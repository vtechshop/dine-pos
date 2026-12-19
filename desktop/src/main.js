'use strict';
// DinePOS desktop app: opens the DinePOS website in its own window and lets the
// site print bills straight to the receipt printer (no print window).

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, Menu, ipcMain, shell, dialog, Notification } = require('electron');
const { startAutoUpdate } = require('./autoUpdate');
const { appUrl, isAppUrl, linkAction, checkPrintRequest, choosePrinter } = require('./config');
const { checkReceipt, receiptBytes, receiptText } = require('./receipt');
const { sendRaw } = require('./rawPrint');

const APP = appUrl();
// Test hook: save each bill the site hands over to this folder instead of printing it.
const PRINT_CAPTURE_DIR = process.env.DINEPOS_PRINT_CAPTURE_DIR || '';
// A stuck print gives up so later bills are not blocked. Generous on purpose: on some PCs
// antivirus scanning makes each print take 30 s or more, and giving up early made the site
// fall back to its own print window (a black pop-up and sometimes a second copy).
const PRINT_TIMEOUT_MS = 120_000;

// Faster start on Windows: run the graphics and network parts inside the app instead of as
// two extra helper programs. Antivirus (seen with McAfee) scans the app again every time it
// starts a helper, and on one shop PC those two helpers alone added ~25 s before the window
// appeared. Web pages still run in their own sandboxed helper.
// Drawing is done in software: with the graphics card's drawing running inside the app, the
// window stayed completely black on a shop PC (1.0.3). Software drawing showed the page at once
// and is plenty for a billing screen.
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('in-process-gpu');
  app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2');
  app.disableHardwareAcceleration();
}

let mainWindow = null;
// Self-update (see autoUpdate.js): null where not possible; updateReady = downloaded version.
let updater = null;
let updateReady = '';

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
  try {
    const win = await printWindow();
    await win.webContents.executeJavaScript(`(${showBill.toString()})(${JSON.stringify(html)})`);
    const deviceName = choosePrinter(readSettings().printer, await installedPrinters());
    return await new Promise(resolve => {
      win.webContents.print({ silent: true, printBackground: true, deviceName }, (ok, reason) => {
        resolve(ok ? { ok: true, printer: deviceName || 'default' } : { ok: false, error: reason || 'Printing failed' });
      });
    });
  } catch (e) {
    discardPrintWindow(); // start fresh next time
    return { ok: false, error: e && e.message ? e.message : 'Printing failed' };
  }
}

// ── Fast printing (plain-text receipt straight to the print queue) ──────────
// About 1 s a bill instead of ~30 s on PCs where antivirus scans the browser's print helpers.
// Answers fallback: true when the bill should be printed the normal way instead (fast printing
// off, not Windows, or text the printer's font can't show such as ₹ or Tamil letters).
const fastPrintOn = () => readSettings().fastPrint !== false;
const paperMm = () => (readSettings().paperMm === 80 ? 80 : 58);

function printReceipt(receipt) {
  const job = printQueue.then(() => withTimeout(printReceiptNow(receipt), PRINT_TIMEOUT_MS));
  printQueue = job.catch(() => {});
  return job;
}

async function printReceiptNow(receipt) {
  const bytes = receiptBytes(receipt, paperMm());
  if (!bytes) return { ok: false, fallback: true, error: 'The bill has letters the printer font cannot print' };
  if (PRINT_CAPTURE_DIR) {
    fs.mkdirSync(PRINT_CAPTURE_DIR, { recursive: true });
    const file = path.join(PRINT_CAPTURE_DIR, `receipt-${Date.now()}.txt`);
    fs.writeFileSync(file, receiptText(receipt, paperMm()));
    return { ok: true, printer: 'capture', file };
  }
  if (!fastPrintOn()) return { ok: false, fallback: true, error: 'Fast printing is off' };
  if (process.platform !== 'win32') return { ok: false, fallback: true, error: 'Fast printing works on Windows only' };
  // The printer list isn't asked for here: that starts one of the browser's print helpers
  // (seconds on a PC with antivirus). The raw sender checks the printer and falls back to the
  // Windows default itself.
  const r = await sendRaw({ printer: readSettings().printer || '', doc: receipt.title || 'Bill', bytes, dir: app.getPath('userData') });
  if (r.ok) return { ok: true, printer: r.printer || 'default', fast: true };
  return { ok: false, fallback: !r.maybePrinted, error: r.error };
}

// One hidden window is kept ready for printing and reused for every bill. Opening a new
// window per bill took 15-40 s on PCs where antivirus scans the app each time it starts a
// window. Its page allows no scripts, no links and nothing loaded from outside (the CSP below),
// so the bill is only ever shown and printed there.
const PRINT_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const PRINT_PAGE = 'data:text/html;charset=utf-8,' + encodeURIComponent(
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PRINT_PAGE_CSP}"></head><body></body></html>`);
let printWin = null;
let printWinReady = null;

function printWindow() {
  if (printWin && !printWin.isDestroyed() && printWinReady) return printWinReady;
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  printWin = win;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('render-process-gone', () => { if (printWin === win) discardPrintWindow(); });
  printWinReady = win.loadURL(PRINT_PAGE).then(() => win, e => { if (printWin === win) discardPrintWindow(); throw e; });
  return printWinReady;
}

function discardPrintWindow() {
  const win = printWin;
  printWin = null;
  printWinReady = null;
  if (win && !win.isDestroyed()) win.destroy();
}

// Runs inside the print window: puts the bill on the page. DOMParser never runs a bill's
// scripts, and the page's CSP blocks any inline handlers, so only the markup and styles show.
function showBill(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const title = doc.title || 'Bill';
  doc.querySelectorAll('script, iframe, object, embed, link, meta[http-equiv]').forEach(n => n.remove());
  document.head.querySelectorAll(':scope > :not(meta[http-equiv])').forEach(n => n.remove());
  for (const n of Array.from(doc.head.childNodes)) document.head.appendChild(document.adoptNode(n));
  document.body.replaceWith(document.adoptNode(doc.body));
  document.title = title;
  return true;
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

ipcMain.handle('dinepos:print-receipt', async (event, receipt) => {
  const from = event.senderFrame ? event.senderFrame.url : '';
  if (!isAppUrl(from, APP)) { console.log('[print] refused: not the DinePOS site'); return { ok: false, error: 'Not allowed' }; }
  const problem = checkReceipt(receipt);
  if (problem) { console.log(`[print] refused: ${problem}`); return { ok: false, fallback: true, error: problem }; }
  const result = await printReceipt(receipt);
  console.log(`[print] fast ${result.ok ? 'ok' : 'failed'}: ${result.ok ? result.printer : result.error}`);
  return result;
});

ipcMain.handle('dinepos:info', async () => ({
  version: app.getVersion(),
  printer: readSettings().printer || '',
  fastPrint: fastPrintOn(),
  paperMm: paperMm(),
}));

// ── Menu (receipt printer choice lives here) ─────────────────────────────────
const SAMPLE_BILL = `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { margin: 2mm; } body { margin: 0; max-width: 72mm; font: 12px/1.35 'Courier New', monospace; }
  h1 { font-size: 15px; text-align: center; margin: 0 0 4px; } hr { border: 0; border-top: 1px dashed #000; }
</style></head><body><h1>DinePOS</h1><div style="text-align:center">Test print</div><hr>
<div>If you can read this, bills will print here.</div><hr><div style="text-align:center">${new Date().toLocaleString('en-IN')}</div></body></html>`;

const SAMPLE_RECEIPT = () => ({
  title: 'DinePOS test print',
  lines: [
    { type: 'text', text: 'DinePOS', align: 'center', bold: true, big: true },
    { type: 'text', text: 'Test print', align: 'center' },
    { type: 'rule' },
    { type: 'text', text: 'If you can read this, bills will print here.' },
    { type: 'pair', left: 'Sample item', right: 'Rs.100.00' },
    { type: 'pair', left: 'TOTAL', right: 'Rs.100.00', bold: true, big: true },
    { type: 'rule' },
    { type: 'text', text: new Date().toLocaleString('en-IN'), align: 'center' },
  ],
});

async function buildMenu() {
  const printers = await installedPrinters();
  const saved = readSettings().printer || '';
  const current = choosePrinter(saved, printers);
  const pick = name => { writeSettings({ ...readSettings(), printer: name }); void buildMenu(); };
  const set = patch => { writeSettings({ ...readSettings(), ...patch }); void buildMenu(); };
  const fast = fastPrintOn();
  const paper = paperMm();

  const printerMenu = [
    { label: 'System default printer', type: 'radio', checked: current === '', click: () => pick('') },
    ...printers.map(p => ({
      label: p.displayName || p.name, type: 'radio', checked: current === p.name, click: () => pick(p.name),
    })),
    { type: 'separator' },
    {
      label: 'Print a test bill',
      click: async () => {
        let r = await printReceipt(SAMPLE_RECEIPT());
        if (!r.ok && r.fallback) r = await printHtml(SAMPLE_BILL);
        if (!r.ok) dialog.showErrorBox('Test print failed', `${r.error}\n\nCheck the printer is on, connected and has paper.`);
      },
    },
    { label: 'Refresh printer list', click: () => void buildMenu() },
    { type: 'separator' },
    ...(process.platform === 'win32' ? [{
      label: 'Fast printing (plain text bills)', type: 'checkbox', checked: fast, click: () => set({ fastPrint: !fast }),
    }] : []),
    {
      label: 'Paper width',
      submenu: [
        { label: '58 mm (2 inch)', type: 'radio', checked: paper === 58, click: () => set({ paperMm: 58 }) },
        { label: '80 mm (3 inch)', type: 'radio', checked: paper === 80, click: () => set({ paperMm: 80 }) },
      ],
    },
  ];

  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'DinePOS',
      submenu: [
        ...(updateReady ? [
          { label: `Restart to update (version ${updateReady})`, click: () => updater && updater.restartNow() },
          { type: 'separator' },
        ] : []),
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
        ...(updater ? [{ label: 'Check for updates', click: () => checkForUpdatesFromMenu() }] : []),
        { label: 'Developer tools (for support)', accelerator: 'CmdOrCtrl+Shift+I', click: () => mainWindow && mainWindow.webContents.toggleDevTools() },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Help → Check for updates: says what happened (the background checks stay quiet).
function checkForUpdatesFromMenu() {
  if (!updater) return;
  void updater.checkNow(r => {
    const say = message => dialog.showMessageBox(mainWindow, { type: 'info', title: 'DinePOS updates', message });
    if (!r.ok) void say('Could not check for updates right now. Check the internet connection and try again later.');
    else if (updateReady) void say(`Version ${updateReady} is ready. Use DinePOS → Restart to update.`);
    else if (r.newer) void say(`Version ${r.latest} is downloading. You will be told when it is ready.`);
    else void say(`You have the latest version (${app.getVersion()}).`);
  });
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
  // The hidden print window must not keep the app open after the main window closes.
  mainWindow.on('closed', () => { mainWindow = null; discardPrintWindow(); });
  // Get the print window ready once the site has loaded, so the first bill does not wait for it.
  mainWindow.webContents.once('did-finish-load', () => { if (!PRINT_CAPTURE_DIR) printWindow().catch(() => {}); });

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
    updater = startAutoUpdate({
      app,
      onReady: version => {
        updateReady = version || 'new';
        void buildMenu();
        if (Notification.isSupported()) {
          new Notification({
            title: 'DinePOS update ready',
            body: 'It installs when you close DinePOS. To install now: DinePOS menu → Restart to update.',
          }).show();
        }
      },
    });
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
