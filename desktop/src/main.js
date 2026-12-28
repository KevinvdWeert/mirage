"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, Menu, ipcMain, session, shell } = require("electron");
const { failureMessage, isEngagementName, isExternalUrl, isWorkspaceUrl, workspaceOrigin } = require("./guard.js");

const COMMAND = path.join(__dirname, "..", "..", "scripts", "mirage");
const START_PAGE = path.join(__dirname, "start.html");
const ICON = path.join(__dirname, "icon.png");
const ACTIVE_RUN = 3;

/** What the start page shows: busy, choosing an engagement, or an error. */
let state = { phase: "starting", message: "Starting Mirage", engagements: [], error: null, activeRun: null };
let window = null;
let origin = null;
let startedHere = false;
let working = false;

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(COMMAND, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const collect = (chunk) => { output = (output + chunk).slice(-20_000); };
    child.stdout.on("data", (chunk) => {
      collect(chunk);
      if (String(chunk).startsWith("Building")) show({ message: "Preparing the workspace after an update" });
    });
    child.stderr.on("data", collect);
    child.on("error", (error) => resolve({ code: 1, output: error.message }));
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}

function show(change) {
  state = { ...state, ...change };
  if (window && !window.isDestroyed()) window.webContents.send("mirage:state", state);
}

async function choose(error = null) {
  const { code, output } = await run(["engagements"]);
  const engagements = code === 0 ? output.split("\n").map((line) => line.trim()).filter(isEngagementName) : [];
  show({ phase: "choose", engagements, error, activeRun: null });
}

async function openWorkspace() {
  show({ phase: "starting", message: "Starting the workspace", error: null });
  const wasRunning = (await run(["running"])).code === 0;
  const { code, output } = await run(["--no-open"]);
  const address = code === 0 ? workspaceOrigin(output) : null;
  if (!address) return choose(failureMessage(output));
  startedHere ||= !wasRunning;
  origin = address;
  await window?.loadURL(`${origin}/workspace`);
}

async function start(engagement, force) {
  if (working) return;
  working = true;
  try {
    if (engagement) {
      show({ phase: "starting", message: `Starting the agents for ${engagement}`, error: null, activeRun: null });
      const { code, output } = await run(["backend", engagement, ...(force ? ["--force"] : [])]);
      if (code === ACTIVE_RUN) { show({ phase: "choose", activeRun: engagement, error: failureMessage(output) }); return; }
      if (code !== 0) { await choose(failureMessage(output)); return; }
    }
    await openWorkspace();
  } catch (error) {
    await choose(error instanceof Error ? error.message : "Mirage could not start.");
  } finally {
    working = false;
  }
}

async function chooseEngagement() {
  if (working || !window) return;
  state = { ...state, phase: "choose", error: null, activeRun: null };
  await window.loadFile(START_PAGE);
  await choose();
}

// ── Window ──────────────────────────────────────────────────────

const boundsFile = () => path.join(app.getPath("userData"), "window.json");

function savedBounds() {
  try {
    const { width, height, maximized } = JSON.parse(fs.readFileSync(boundsFile(), "utf8"));
    if (Number.isFinite(width) && Number.isFinite(height)) return { width, height, maximized: maximized === true };
  } catch { /* First start, or an unreadable file: use the default size. */ }
  return { width: 1440, height: 900, maximized: false };
}

function saveBounds() {
  try {
    const { width, height } = window.getNormalBounds();
    fs.writeFileSync(boundsFile(), JSON.stringify({ width, height, maximized: window.isMaximized() }));
  } catch { /* Not worth interrupting a close for. */ }
}

function createWindow() {
  const { width, height, maximized } = savedBounds();
  window = new BrowserWindow({
    width, height, minWidth: 420, minHeight: 480, title: "Mirage", icon: ICON,
    backgroundColor: "#0b1416", autoHideMenuBar: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      // Keep following a run while the window is in the background.
      backgroundThrottling: false,
    },
  });
  window.once("ready-to-show", () => { if (maximized) window.maximize(); window.show(); });
  window.on("close", saveBounds);
  window.on("closed", () => { window = null; });
  window.on("page-title-updated", (event) => event.preventDefault());

  const contents = window.webContents;
  const outside = (url) => { if (isExternalUrl(url) && !isWorkspaceUrl(url, origin)) void shell.openExternal(url); };
  contents.setWindowOpenHandler(({ url }) => {
    // Exports open in a new window; downloading keeps the current page.
    if (isWorkspaceUrl(url, origin)) contents.downloadURL(url);
    else outside(url);
    return { action: "deny" };
  });
  const guard = (event) => {
    if (isWorkspaceUrl(event.url, origin)) return;
    event.preventDefault();
    outside(event.url);
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  contents.on("did-fail-load", (_event, code, _description, url, isMainFrame) => {
    // -3 is a load that was replaced by another one.
    if (!isMainFrame || code === -3 || !isWorkspaceUrl(url, origin)) return;
    void window?.loadFile(START_PAGE).then(() => choose("The workspace stopped responding."));
  });
  void window.loadFile(START_PAGE);
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Mirage", submenu: [
      { label: "Workspace", accelerator: "CmdOrCtrl+1", click: () => { if (origin) void window?.loadURL(`${origin}/workspace`); } },
      { label: "Dashboard", accelerator: "CmdOrCtrl+2", click: () => { if (origin) void window?.loadURL(`${origin}/dashboard`); } },
      { label: "Switch engagement...", accelerator: "CmdOrCtrl+E", click: () => void chooseEngagement() },
      { type: "separator" },
      { role: "quit", label: "Quit" },
    ] },
    { role: "editMenu" },
    { label: "View", submenu: [
      { role: "reload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
      { type: "separator" }, { role: "togglefullscreen" }, { role: "toggleDevTools" },
    ] },
  ]));
}

// ── Messages from the pages ─────────────────────────────────────

const startPageUrl = require("node:url").pathToFileURL(START_PAGE).href;
const fromStartPage = (event) => event.senderFrame?.parent === null && event.senderFrame.url === startPageUrl;
const fromWorkspace = (event) => event.senderFrame?.parent === null && isWorkspaceUrl(event.senderFrame.url, origin);

ipcMain.handle("mirage:state", (event) => (fromStartPage(event) ? state : null));
ipcMain.handle("mirage:start", (event, engagement, force) => {
  if (!fromStartPage(event) || (engagement !== null && !isEngagementName(engagement))) return;
  void start(engagement, force === true);
});
ipcMain.handle("mirage:choose", (event) => { if (fromWorkspace(event)) void chooseEngagement(); });

// ── Lifecycle ───────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.whenReady().then(() => {
    const allowed = (permission, url) => ["notifications", "clipboard-sanitized-write"].includes(permission) && isWorkspaceUrl(url, origin);
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => callback(allowed(permission, details.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => allowed(permission, requestingOrigin));
    buildMenu();
    createWindow();
    void start(null, false);
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => {
    // The agents run in the backend and continue; only our own server stops.
    if (startedHere) spawn(COMMAND, ["stop"], { detached: true, stdio: "ignore" }).unref();
  });
}
