'use strict';
// Fast printing on Windows: hands ready-made receipt bytes to the Windows print queue as RAW data,
// using Windows' own PowerShell. This skips the browser's print system, which starts extra helper
// programs for every bill; on PCs where antivirus scans each helper that took ~30 s per bill.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const RAW_TIMEOUT_MS = 30_000;

// Reads { printer, doc, data (base64) } from stdin. An empty or no-longer-installed printer means
// the Windows default. Prints OK <printer used>, or ERR <reason>.
const SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class DinePosRaw {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern int StartDocPrinter(IntPtr h, int l, DOCINFO d);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool WritePrinter(IntPtr h, byte[] b, int c, out int w);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool GetDefaultPrinter(StringBuilder b, ref int size);
  public static bool Exists(string n) { IntPtr h; if (!OpenPrinter(n, out h, IntPtr.Zero)) return false; ClosePrinter(h); return true; }
  public static string Default() { int n = 512; var b = new StringBuilder(n); return GetDefaultPrinter(b, ref n) ? b.ToString() : ""; }
  public static string Send(string printer, string doc, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "ERR printer not found: " + printer;
    try {
      if (StartDocPrinter(h, 1, new DOCINFO { pDocName = doc, pDataType = "RAW" }) == 0) return "ERR could not start the print job (" + Marshal.GetLastWin32Error() + ")";
      int w = 0; bool ok;
      try { StartPagePrinter(h); ok = WritePrinter(h, data, data.Length, out w); EndPagePrinter(h); }
      finally { EndDocPrinter(h); }
      return ok && w == data.Length ? "OK" : "ERR the printer did not take the bill (" + Marshal.GetLastWin32Error() + ")";
    } finally { ClosePrinter(h); }
  }
}
"@
try {
  $job = [Console]::In.ReadToEnd() | ConvertFrom-Json
  # The chosen printer if it is still installed, else the Windows default (as the normal print does)
  $printer = $job.printer
  if ($printer -and -not [DinePosRaw]::Exists($printer)) { $printer = '' }
  if (-not $printer) { $printer = [DinePosRaw]::Default() }
  if (-not $printer) { 'ERR no printer chosen'; exit 1 }
  $r = [DinePosRaw]::Send($printer, $job.doc, [Convert]::FromBase64String($job.data))
  if ($r -eq 'OK') { 'OK ' + $printer } else { $r }
} catch { 'ERR ' + $_.Exception.Message; exit 1 }
`;

function powershellExe() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** Writes the helper script once per app start (PowerShell can't read it from inside the app package). */
let scriptPath = null;
function helperScript(dir) {
  if (scriptPath && fs.existsSync(scriptPath)) return scriptPath;
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, 'dinepos-raw-print.ps1');
  fs.writeFileSync(p, SCRIPT, 'utf8');
  scriptPath = p;
  return p;
}

/** Sends `bytes` to `printer` ('' = Windows default). Resolves { ok, printer?, error?, timedOut?, maybePrinted? }. */
function sendRaw({ printer, doc, bytes, dir, timeoutMs = RAW_TIMEOUT_MS }) {
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve({ ok: false, error: 'Fast printing works on Windows only' });
    let child;
    try {
      child = spawn(powershellExe(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helperScript(dir)],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return resolve({ ok: false, error: e && e.message ? e.message : 'Could not start printing' });
    }
    let out = '';
    let done = false;
    const finish = r => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ ok: false, timedOut: true, maybePrinted: true, error: 'The printer did not respond' }); }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', () => { /* ignored: the result line says what happened */ });
    child.on('error', e => finish({ ok: false, error: e.message }));
    child.on('close', () => {
      const line = out.trim().split(/\r?\n/).pop() || '';
      if (/^OK( |$)/.test(line)) return finish({ ok: true, printer: line.slice(3) });
      const error = line.replace(/^ERR\s*/, '') || 'Printing failed';
      // Part of the bill may already be in the print queue: don't print it a second way too.
      finish({ ok: false, error, maybePrinted: /did not take/.test(error) });
    });
    child.stdin.end(JSON.stringify({ printer: printer || '', doc: String(doc || 'Bill').slice(0, 100), data: bytes.toString('base64') }));
  });
}

module.exports = { sendRaw, SCRIPT, RAW_TIMEOUT_MS };
