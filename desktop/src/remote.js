"use strict";
/* The phone section of the settings. Uses the helpers of settings.js. */

const REFRESH_MS = 2000;
let remoteStatus = null;
let remoteCode = null;
let remoteTimer;

function ago(at) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** Drawn as one shape on white, with the empty border that cameras need. */
function qrImage(rows) {
  const make = (tag, attributes) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  };
  const size = rows.length + 8;
  const image = make("svg", { viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": "QR code with the address for your phone", "shape-rendering": "crispEdges" });
  const squares = rows.flatMap((row, y) => [...row].flatMap((cell, x) => (cell === "1" ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])));
  image.append(make("rect", { width: size, height: size, fill: "#fff" }), make("path", { d: squares.join(""), fill: "#000" }));
  return image;
}

function phoneCard(name, detail, ...actions) {
  const card = document.createElement("div");
  card.className = "account";
  const head = document.createElement("div");
  head.className = "account-head";
  head.append(text("h3", name), ...actions);
  card.append(head, text("p", detail));
  return card;
}

function showCode() {
  const node = element("remote-code");
  node.hidden = !remoteCode;
  if (!remoteCode) { node.replaceChildren(); return; }
  const steps = document.createElement("ol");
  const last = text("li", "Enter this code there within 2 minutes:");
  last.append(text("strong", remoteCode.code));
  steps.append(text("li", `Scan the code or open ${remoteCode.url}`), text("li", "Add the page to your home screen and open it from there."), last);
  node.replaceChildren(qrImage(remoteCode.qr), steps);
}

function showRemote() {
  const { running, url, waiting, phones, codeExpiresAt } = remoteStatus;
  if (remoteCode && remoteCode.expiresAt !== codeExpiresAt) { remoteCode = null; showCode(); }
  element("remote-status").textContent = !url
    ? "This computer has no address for phones yet. Set it in a terminal with: mirage remote address https://NAME.TAILNET.ts.net"
    : running ? `Remote control is on, at ${url}` : "Remote control is off. No phone can connect.";
  const toggle = element("remote-toggle");
  toggle.hidden = false;
  toggle.textContent = running ? "Turn off" : "Turn on";
  element("remote-pair").hidden = !running || !url;
  element("remote-pair").textContent = remoteCode ? "New code" : "Pair a phone";
  element("remote-waiting").replaceChildren(...waiting.map(({ id, name }) => phoneCard(`Allow "${name}"?`, "This phone entered the right code. It can then read your engagements and steer runs.",
    button("Allow", () => void askRemote("confirm", id), "allow", `Allow ${name}`), button("Refuse", () => void askRemote("refuse", id), "", `Refuse ${name}`))));
  element("remote-phones").replaceChildren(...phones.map(({ id, name, lastUsed, notifications, passkey }) => phoneCard(name, `Last used ${ago(lastUsed)}, notifications ${notifications ? "on" : "off"}, passkey ${passkey ? "on" : "off"}`,
    button("Remove", () => void askRemote("remove", id), "", `Remove ${name}`))));
  clearTimeout(remoteTimer);
  // Only while a phone is being paired does anything change by itself.
  if (codeExpiresAt || waiting.length) remoteTimer = setTimeout(() => void refreshRemote(), REFRESH_MS);
}

/** Replacing the buttons would take the focus from someone who uses the keyboard. */
async function refreshRemote() {
  const answer = await window.mirage.remote("status").catch(() => null);
  if (answer?.result) {
    const changed = JSON.stringify(answer.result) !== JSON.stringify(remoteStatus);
    remoteStatus = answer.result;
    if (changed) { showRemote(); return; }
  }
  remoteTimer = setTimeout(() => void refreshRemote(), REFRESH_MS);
}

const askRemote = (command, value) => perform(async () => {
  clearTimeout(remoteTimer);
  const { result, error } = await window.mirage.remote(command, value);
  showError(error);
  if (error) return;
  if (command === "pair") {
    remoteCode = result;
    remoteStatus = { ...remoteStatus, codeExpiresAt: result.expiresAt };
    showCode();
  } else {
    remoteStatus = result;
  }
  showRemote();
});

element("remote-toggle").addEventListener("click", () => void askRemote(remoteStatus.running ? "off" : "on"));
element("remote-pair").addEventListener("click", () => void askRemote("pair"));
void window.mirage.remote("status").then(({ result, error }) => {
  if (error) { element("remote-status").textContent = error; return; }
  remoteStatus = result;
  showRemote();
}, () => { element("remote-status").textContent = "Remote control could not be checked."; });
