import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AllowRun } from "./home";

const show = (state: { asks: boolean | null; running?: boolean; on?: boolean }) =>
  renderToStaticMarkup(<AllowRun running on={false} busy={false} onChange={() => {}} {...state} />);

test("agents that never ask get a line instead of a switch that does nothing", () => {
  const line = show({ asks: false });
  assert.match(line, /Everything is allowed/);
  assert.match(line, /Ask me before risky actions/);
  assert.doesNotMatch(line, /<button|role="switch"/);
});

test("agents that ask get the switch, which works during a run", () => {
  const off = show({ asks: true });
  assert.match(off, /role="switch" aria-checked="false"/);
  assert.doesNotMatch(off, /disabled/);
  assert.match(show({ asks: true, on: true }), /aria-checked="true"/);
  assert.match(show({ asks: true, running: false }), /disabled/);
});

test("nothing is claimed while it is not known whether the agents ask", () => {
  assert.equal(show({ asks: null }), "");
});
