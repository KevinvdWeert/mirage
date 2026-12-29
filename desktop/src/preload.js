"use strict";
const { contextBridge, ipcRenderer } = require("electron");

// The main process checks who is asking; see ipcMain in main.js.
contextBridge.exposeInMainWorld("mirage", {
  start: (engagement, force) => ipcRenderer.invoke("mirage:start", engagement ?? null, force === true),
  chooseEngagement: () => ipcRenderer.invoke("mirage:choose"),
  saveReport: (engagementId) => ipcRenderer.invoke("mirage:save-report", engagementId),
  openSettings: () => ipcRenderer.invoke("mirage:open-settings"),
  closeSettings: () => ipcRenderer.invoke("mirage:close-settings"),
  settings: () => ipcRenderer.invoke("mirage:settings"),
  checkClaude: () => ipcRenderer.invoke("mirage:check-claude"),
  saveSettings: (change) => ipcRenderer.invoke("mirage:save-settings", change),
  remote: (command, value) => ipcRenderer.invoke("mirage:remote", command, value ?? null),
  stopBackend: (force) => ipcRenderer.invoke("mirage:stop-backend", force === true),
  state: () => ipcRenderer.invoke("mirage:state"),
  onState: (listener) => { ipcRenderer.on("mirage:state", (_event, state) => listener(state)); },
});
