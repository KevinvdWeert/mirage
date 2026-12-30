"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { failureMessage, isBackendOff, isEngagementId, isEngagementName, isExternalUrl, isWorkspaceUrl, remoteCommand, workspaceOrigin } = require("../src/guard.js");

test("only the workspace itself may load inside the window", () => {
  const origin = "http://localhost:3000";
  assert.equal(isWorkspaceUrl("http://localhost:3000/workspace/x", origin), true);
  assert.equal(isWorkspaceUrl("http://localhost:3000.evil.test/", origin), false);
  assert.equal(isWorkspaceUrl("http://localhost:3001/", origin), false);
  assert.equal(isWorkspaceUrl("file:///etc/passwd", origin), false);
  assert.equal(isWorkspaceUrl("http://localhost:3000/", null), false);
});

test("only web links leave the app", () => {
  assert.equal(isExternalUrl("https://example.com"), true);
  for (const value of ["file:///etc/passwd", "javascript:alert(1)", "vscode://x", "not a url"]) assert.equal(isExternalUrl(value), false);
});

test("engagement names cannot be read as options or paths", () => {
  assert.equal(isEngagementName("noctua"), true);
  for (const value of ["--force", "../x", "a b", "", null, "-a-", "UPPER"]) assert.equal(isEngagementName(value), false);
});

test("a report address holds nothing but an id", () => {
  assert.equal(isEngagementId("cm5x0a1b20000abcd1234efgh"), true);
  for (const value of ["../settings", "a?b", "a/b", "", null, "a".repeat(65)]) assert.equal(isEngagementId(value), false);
});

test("the address is taken from a local address only", () => {
  assert.equal(workspaceOrigin("Building...\nMirage is running: http://localhost:3000\n"), "http://localhost:3000");
  assert.equal(workspaceOrigin("Mirage is running: http://example.com:3000\n"), null);
});

test("a failed start shows its reason", () => {
  assert.equal(failureMessage("[web-local] ERROR: LangGraph is not listening\nmirage: the workspace did not start\n"), "LangGraph is not listening");
  assert.equal(failureMessage(""), "Mirage could not start.");
  assert.equal(failureMessage("✗ OpenAI: fill in the field\n"), "OpenAI: fill in the field");
});

test("a backend that is turned off is not reported as a failure", () => {
  assert.equal(isBackendOff("[web-local] ERROR: mirage-postgres is not ready. Start the agents with: mirage backend NAME"), true);
  assert.equal(isBackendOff("[web-local] ERROR: port 3000 is already in use"), false);
});

test("the settings page can only ask for known remote control commands", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(remoteCommand("status", null), ["remote", "status", "--json"]);
  assert.deepEqual(remoteCommand("pair", null), ["remote", "pair", "--json"]);
  assert.deepEqual(remoteCommand("on", null), ["remote", "on"]);
  assert.deepEqual(remoteCommand("off", undefined), ["remote", "off"]);
  assert.deepEqual(remoteCommand("remove", id), ["remote", "remove", id, "--json"]);
  for (const [command, value] of [["remove", "--json"], ["remove", null], ["confirm", "Pixel; rm"], ["status", id], ["serve", null], ["address", "https://x.test"], ["constructor", null], [null, null]]) {
    assert.equal(remoteCommand(command, value), null, `${command} ${value}`);
  }
});
