'use strict';
// The only things the DinePOS site can ask the desktop app for: print a bill (as HTML or as a plain-text receipt), and app info.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dineposDesktop', {
  isDesktop: true,
  platform: process.platform,
  /** Prints the given bill HTML straight to the chosen receipt printer. Resolves { ok, error? }. */
  printHtml: html => ipcRenderer.invoke('dinepos:print-html', String(html)),
  /** Fast printing: a plain-text receipt { title, lines } straight to the printer. Resolves { ok, fallback?, error? }. */
  printReceipt: receipt => ipcRenderer.invoke('dinepos:print-receipt', receipt),
  info: () => ipcRenderer.invoke('dinepos:info'),
});
