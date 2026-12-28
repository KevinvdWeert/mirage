"use strict";
const { contextBridge, ipcRenderer } = require("electron");

// The main process checks who is asking; see ipcMain in main.js.
contextBridge.exposeInMainWorld("mirage", {
  start: (engagement, force) => ipcRenderer.invoke("mirage:start", engagement ?? null, force === true),
  chooseEngagement: () => ipcRenderer.invoke("mirage:choose"),
  state: () => ipcRenderer.invoke("mirage:state"),
  onState: (listener) => { ipcRenderer.on("mirage:state", (_event, state) => listener(state)); },
});
