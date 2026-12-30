"use strict";

/** The workspace runs on this computer only; anything else is a web page. */
function isWorkspaceUrl(value, origin) {
  if (!origin) return false;
  try {
    return new URL(value).origin === origin;
  } catch {
    return false;
  }
}

/** Links that may be handed to the default browser. */
function isExternalUrl(value) {
  try {
    return ["https:", "http:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Engagements are folder names; the same rule as the workspace itself. */
function isEngagementName(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(value);
}

/** The local address in the output of the mirage command, or null. */
function workspaceOrigin(output) {
  const match = /^Mirage is running: (http:\/\/(?:localhost|127\.0\.0\.1):\d+)\s*$/m.exec(output);
  return match ? match[1] : null;
}

/** The last useful line of a failed command, without its program prefix. */
function failureMessage(output) {
  const lines = output.split("\n").map((line) => line.replace(/\u001b\[[0-9;]*m/g, "").trim()).filter(Boolean);
  const line = lines.findLast((entry) => /ERROR:/.test(entry)) ?? lines.at(-1) ?? "Mirage could not start.";
  return line.replace(/^\[web-local\]\s*/, "").replace(/^ERROR:\s*/, "").replace(/^mirage:\s*/, "").replace(/^✗\s*/, "");
}

/** The workspace could not start only because the backend is turned off. */
function isBackendOff(output) {
  return /-postgres is not ready|LangGraph is not listening/.test(output);
}

/** Ids come from the workspace page and end up in an address. */
function isEngagementId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

const REMOTE = new Map([["on", []], ["off", []], ["status", ["--json"]], ["pair", ["--json"]]]);
const REMOTE_PHONE = ["confirm", "refuse", "remove"];

/** The arguments for one remote control command of the settings page, or null. */
function remoteCommand(command, value) {
  if (REMOTE_PHONE.includes(command)) return typeof value === "string" && /^[0-9a-f-]{36}$/.test(value) ? ["remote", command, value, "--json"] : null;
  const options = REMOTE.get(command);
  return options && value == null ? ["remote", command, ...options] : null;
}

module.exports = { failureMessage, isEngagementId, isBackendOff, isEngagementName, isExternalUrl, isWorkspaceUrl, remoteCommand, workspaceOrigin };
