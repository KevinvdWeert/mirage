"use strict";
const element = (id) => document.getElementById(id);
const GROUPS = { subscription: "Subscriptions", key: "API keys", local: "On this computer" };

/** Whose Claude account is in use; filled in after the page is shown. */
let claude = null;
let view = null;
/** What the person changed: account order, and only the values they typed. */
let priority = [];
let values = {};

function button(label, action, className = "", description = label) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  node.setAttribute("aria-label", description);
  node.addEventListener("click", action);
  return node;
}

function text(tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

function claudeStatus() {
  const login = claude?.login;
  switch (claude?.state) {
    case "login": return `In use: your Claude Code login, ${login}.`;
    case "same": return `In use: the stored token. It belongs to your Claude Code login, ${login}.`;
    case "other": return `In use: the stored token. It belongs to a different account than your Claude Code login, ${login}. Remove the token to use that login.`;
    case "rejected": return "Anthropic no longer accepts the stored token. Make a new one with: claude setup-token";
    case "unknown": return "It could not be checked which account is in use.";
    default: return "Checking which account is in use";
  }
}

async function checkClaude() {
  claude = null;
  const result = await window.mirage.checkClaude().catch(() => null);
  claude = result?.settings ?? { state: "unknown" };
  const node = document.getElementById("claude-status");
  if (node) node.textContent = claudeStatus();
}

function changed() {
  element("saved").textContent = "Not saved yet";
}

function fieldRow(account, field) {
  const label = text("label", field.label);
  const row = document.createElement("div");
  row.className = "row";
  const input = document.createElement("input");
  input.type = field.secret ? "password" : "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  const removed = values[field.env] === "";
  const stored = field.set && !removed;
  input.value = values[field.env] ?? field.value ?? "";
  input.placeholder = field.secret && stored ? "Stored. Type a new one to replace it" : field.default ?? "";
  input.addEventListener("input", () => {
    // An emptied secret box means "keep what is stored"; removing is a button.
    if (field.secret && input.value === "") delete values[field.env];
    else values[field.env] = input.value;
    changed();
  });
  row.append(input);
  if (field.secret && stored) {
    row.append(button("Remove", () => { values[field.env] = ""; changed(); render(); }, "", `Remove the stored ${field.label} of ${account.label}`));
  }
  label.append(row);
  return label;
}

function move(id, step) {
  const from = priority.indexOf(id);
  const to = from + step;
  if (to < 0 || to >= priority.length) return;
  [priority[from], priority[to]] = [priority[to], priority[from]];
  changed();
  render();
}

function accountCard(account, position) {
  const card = document.createElement("div");
  card.className = "account";
  const head = document.createElement("div");
  head.className = "account-head";
  const up = button("↑", () => move(account.id, -1), "icon", `Use ${account.label} earlier`);
  const down = button("↓", () => move(account.id, 1), "icon", `Use ${account.label} later`);
  up.disabled = position === 0;
  down.disabled = position === priority.length - 1;
  const off = button("Do not use", () => {
    priority = priority.filter((id) => id !== account.id);
    changed();
    render();
  }, "", `Do not use ${account.label}`);
  head.append(text("h3", account.label), up, down, off);
  card.append(head);
  if (account.help) card.append(text("p", account.help));
  if (account.id === "anthropic_oauth" && account.enabled) {
    const status = text("p", claudeStatus());
    status.id = "claude-status";
    status.className = "status";
    status.setAttribute("role", "status");
    card.append(status);
  } else if (account.loginFound) card.append(text("p", "A login was found on this computer."));
  card.append(...account.fields.map((field) => fieldRow(account, field)));
  return card;
}

function render() {
  const byId = new Map(view.accounts.map((account) => [account.id, account]));
  priority = priority.filter((id) => byId.has(id));
  element("used").replaceChildren(...(priority.length
    ? priority.map((id, position) => accountCard(byId.get(id), position))
    : [text("p", "No account is in use. The agents need at least one.")]));

  const first = new Option("Choose an account", "");
  const groups = Object.entries(GROUPS).map(([group, label]) => {
    const node = document.createElement("optgroup");
    node.label = label;
    node.append(...view.accounts.filter((account) => account.group === group && !priority.includes(account.id))
      .map((account) => new Option(account.label, account.id)));
    return node;
  });
  element("add").replaceChildren(first, ...groups);
}

function renderBackend(activeRun = false) {
  const running = view.backendRunning;
  element("backend-status").textContent = activeRun
    ? "A run is still active. Turning off now stops it."
    : running ? "The backend is on." : "The backend is off.";
  element("stop").hidden = !running || activeRun;
  element("force").hidden = !activeRun;
  element("start").textContent = running ? "Restart agents" : "Start agents";
}

function showError(message) {
  element("error").hidden = !message;
  element("error").textContent = message ?? "";
  if (message) element("error").scrollIntoView({ block: "nearest" });
}

function accept(next) {
  view = next;
  priority = view.accounts.filter((account) => account.enabled).map((account) => account.id);
  values = {};
  element("profile").value = view.profile;
  element("approvals").checked = view.approvals;
  element("loading").hidden = true;
  element("content").hidden = false;
  renderBackend();
  render();
  void checkClaude();
}

/** Run one action at a time; the buttons wait until it is done. */
async function perform(action) {
  const enabled = [...document.querySelectorAll("button:not(:disabled)")];
  for (const node of enabled) node.disabled = true;
  showError(null);
  try {
    return await action();
  } catch {
    showError("Mirage did not answer. Try again.");
  } finally {
    for (const node of enabled) node.disabled = false;
  }
}

const stop = (force) => perform(async () => {
  element("backend-status").textContent = "Turning off, this takes about 20 seconds";
  const result = await window.mirage.stopBackend(force);
  if (result.stopped) view.backendRunning = false;
  renderBackend(result.activeRun === true);
  showError(result.error);
});

element("stop").addEventListener("click", () => void stop(false));
element("force").addEventListener("click", () => void stop(true));
element("start").addEventListener("click", () => void window.mirage.chooseEngagement());
element("back").addEventListener("click", () => void window.mirage.closeSettings());
element("profile").addEventListener("change", changed);
element("approvals").addEventListener("change", changed);
element("add").addEventListener("change", () => {
  const id = element("add").value;
  if (!id) return;
  priority.push(id);
  changed();
  render();
  element("used").lastElementChild.querySelector("input, button")?.focus();
});
element("form").addEventListener("submit", (event) => {
  event.preventDefault();
  void perform(async () => {
    const result = await window.mirage.saveSettings({ profile: element("profile").value, approvals: element("approvals").checked, priority, values });
    if (result.error) { showError(result.error); return; }
    accept(result.settings);
    element("saved").textContent = view.backendRunning ? "Saved. Restart the agents to use the change." : "Saved.";
  });
});

void window.mirage.settings().then(
  (result) => { if (result.error) { element("loading").hidden = true; showError(result.error); } else accept(result.settings); },
  () => showError("The settings could not be read."),
);
