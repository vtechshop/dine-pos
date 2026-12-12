'use strict';
// The only things the DinePOS site can ask the desktop app for: print a bill, and app info.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dineposDesktop', {
  isDesktop: true,
  platform: process.platform,
  /** Prints the given bill HTML straight to the chosen receipt printer. Resolves { ok, error? }. */
  printHtml: html => ipcRenderer.invoke('dinepos:print-html', String(html)),
  info: () => ipcRenderer.invoke('dinepos:info'),
});
