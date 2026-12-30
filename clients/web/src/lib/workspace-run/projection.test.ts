import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEvent, createProjection, diffItems, lastRun, openQuestion, projectItems, runFailure, unwrapOutput, TEXT_LIMIT } from "./projection";
import type { SpecialistItem } from "./types";

const human = (id: string, content: string) => ({ id, type: "human", content });
const ai = (id: string, content: string, tool_calls: unknown[] = []) => ({ id, type: "ai", content, tool_calls });
const result = (tool_call_id: string, content: string, status = "success", name = "bash") =>
  ({ id: `r-${tool_call_id}`, type: "tool", name, tool_call_id, content, status });
const task = (id: string, agent: string, description: string, task_id = "") =>
  ({ id, name: "task", args: { subagent_type: agent, description, task_id } });
const event = (session_id: string, type: string, second: number, extra: object = {}) =>
  ({ type, session_id, agent: "recon", created_at: `2026-01-01T00:00:${String(second).padStart(2, "0")}Z`, ...extra });
const specialists = (items: ReturnType<typeof projectItems>) => items.filter((item): item is SpecialistItem => item.kind === "specialist");

test("joining halfway through a run shows earlier work once", () => {
  const transcript = [
    event("s1", "subagent_start", 1, { prompt: "Scan the host" }),
    event("s1", "subagent_tool_call", 2, { id: "t1", tool: "bash", args: { command: "id" } }),
    event("s1", "subagent_tool_result", 3, { id: "t1", tool: "bash", content: "uid=0", status: "success" }),
  ];
  const messages = [human("h1", "go"), ai("a1", "Starting", [task("c1", "recon", "Scan the host fully")])];
  const projection = createProjection({ values: { messages, subagent_transcripts: transcript } }, 5000);
  const before = projectItems(projection, true);
  applyEvent(projection, { id: "1000-0", event: "values", data: { messages: messages.slice(0, 1) } });
  for (const entry of transcript) {
    applyEvent(projection, { id: "2000-0", event: "custom", data: entry });
    applyEvent(projection, { id: "2000-1", event: "custom|tools:1", data: entry });
  }
  applyEvent(projection, { id: "3000-0", event: "values", data: { messages } });
  const after = projectItems(projection, true);
  assert.deepEqual(after.map((item) => item.id), before.map((item) => item.id));
  assert.equal(specialists(after)[0].steps.length, 1);
  assert.equal(after.find((item) => item.id === "h1")?.at, 1000);
  assert.equal(after.find((item) => item.id === "a1")?.at, 3000);
});

test("older turns do not get the start time of a later run", () => {
  const messages = [human("h1", "first"), ai("a1", "done"), human("h2", "second")];
  const projection = createProjection({ values: { messages } }, 5000);
  applyEvent(projection, { id: "4000-0", event: "values", data: { messages } });
  assert.deepEqual(projectItems(projection, true).map((item) => item.at), [undefined, undefined, 4000]);
});

test("a rejected dispatch is failed, not running forever", () => {
  const messages = [ai("a1", "", [task("c1", "recon", "Scan")]), result("c1", "stale OPPLAN revision", "error", "task")];
  const [item] = specialists(projectItems(createProjection({ values: { messages } }, 0), true));
  assert.equal(item.status, "failed");
  assert.equal(item.note, "stale OPPLAN revision");
});

test("parallel sessions of the same specialist stay separate", () => {
  const messages = [ai("a1", "", [task("c1", "recon", "Scan alpha", "o1"), task("c2", "recon", "Scan beta")])];
  const subagent_transcripts = [
    event("s2", "subagent_start", 1, { prompt: "Scan beta" }),
    event("s1", "subagent_start", 2, { prompt: "Scan alpha" }),
    event("s2", "subagent_end", 3, { error: true }),
    event("s1", "subagent_end", 4),
  ];
  const objectives = [{ id: "o1", title: "Map alpha", status: "completed" }];
  const items = specialists(projectItems(createProjection({ values: { messages, subagent_transcripts, objectives } }, 0), true));
  assert.deepEqual(items.map((item) => [item.id, item.title, item.status]), [["c1", "Map alpha", "done"], ["c2", "Scan beta", "failed"]]);
});

test("unfinished work is stopped once the run has ended", () => {
  const messages = [ai("a1", "", [{ id: "c1", name: "bash", args: {} }, task("c2", "recon", "Scan")])];
  const subagent_transcripts = [event("s1", "subagent_start", 1, { prompt: "Scan" }), event("s1", "subagent_tool_call", 2, { id: "t", tool: "bash" })];
  const projection = createProjection({ values: { messages, subagent_transcripts } }, 0);
  const statuses = (active: boolean) => projectItems(projection, active).flatMap((item) =>
    item.kind === "specialist" ? [item.status, ...item.steps.map((step) => (step.kind === "tool" ? step.status : ""))] : item.kind === "tool" ? [item.status] : []);
  assert.deepEqual(statuses(true), ["running", "running", "running"]);
  assert.deepEqual(statuses(false), ["stopped", "stopped", "stopped"]);
});

test("live text becomes the final message instead of appearing twice", () => {
  const projection = createProjection({ values: { messages: [human("h1", "go")] } }, 0);
  const announce = (id: string, checkpoint: string) =>
    applyEvent(projection, { event: "messages/metadata", data: { [id]: { metadata: { langgraph_checkpoint_ns: checkpoint } } } });
  announce("s1", "tools:1|model:2");
  applyEvent(projection, { id: "9-0", event: "messages/partial", data: [{ id: "s1", type: "AIMessageChunk", content: "specialist report" }] });
  assert.equal(projectItems(projection, true).length, 1);
  announce("a1", "model:1");
  applyEvent(projection, { id: "10-0", event: "messages/partial", data: [{ id: "a1", type: "AIMessageChunk", content: "Hel" }] });
  assert.deepEqual(projectItems(projection, true).at(-1), { kind: "agent", id: "a1", text: "Hel", streaming: true });
  applyEvent(projection, { id: "11-0", event: "messages/partial|tools:1", data: [{ id: "x", type: "ai", content: "specialist text" }] });
  applyEvent(projection, { id: "12-0", event: "values", data: { messages: [human("h1", "go"), ai("a1", "Hello")] } });
  const items = projectItems(projection, true);
  assert.equal(items.length, 2);
  assert.equal(items[1].kind === "agent" && items[1].text, "Hello");
});

test("questions and answers read as conversation", () => {
  const messages = [ai("a1", "", [{ id: "q1", name: "ask_user_question", args: { question: "Which host?" } }]), result("q1", "app.test", "success", "ask_user_question")];
  assert.deepEqual(projectItems(createProjection({ values: { messages } }, 0), false).map((item) => [item.kind, "text" in item && item.text]), [["agent", "Which host?"], ["user", "app.test"]]);
  const state = { tasks: [{ interrupts: [{ value: { type: "ask_user_question", id: "q2", question: "Go?", options: [{ label: "Yes", description: "" }], multi_select: true } }] }] };
  assert.deepEqual(openQuestion(state), { id: "q2", header: "", question: "Go?", options: [{ label: "Yes", description: "" }], multiSelect: true, allowOther: false });
  assert.equal(openQuestion({ tasks: [] }), null);
});

test("oversized output is cut and says so", () => {
  const messages = [ai("a1", "", [{ id: "c1", name: "bash", args: { command: "x".repeat(9000) } }]), result("c1", "y".repeat(TEXT_LIMIT + 7))];
  const [item] = projectItems(createProjection({ values: { messages } }, 0), false);
  assert.ok(item.kind === "tool");
  assert.match(item.result ?? "", /… 7 more characters not shown$/);
  assert.ok(String(item.args.command).length < 5000);
});

test("internal reminders and credentials in graph state never reach the view", () => {
  const secret = "sk-secret";
  const messages = [
    { ...human("h1", "<system-reminder>internal</system-reminder>"), additional_kwargs: { secret } },
    { ...ai("a1", "Hi"), response_metadata: { secret } },
  ];
  const projection = createProjection({ values: { proxy_api_key: secret, messages, objectives: [{ id: "o", title: "t", secret }] } }, 0);
  applyEvent(projection, { id: "9-0", event: "values", data: { proxy_api_key: secret, messages } });
  const items = projectItems(projection, false);
  assert.deepEqual(items.map((item) => item.id), ["a1"]);
  assert.doesNotMatch(JSON.stringify([items, projection.objectives]), /sk-secret/);
});

test("instructions the runtime writes to the agent are not shown as the operator's", () => {
  const messages = [human("h1", "Go"), { ...human("h2", "Runtime directive"), additional_kwargs: { mirage_internal: true } }, ai("a1", "Hi")];
  const items = projectItems(createProjection({ values: { messages } }, 0), false);
  assert.deepEqual(items.map((item) => item.id), ["h1", "a1"]);
});

test("only changed items are sent again", () => {
  const sent = new Map<string, string>();
  const first = { kind: "agent", id: "a", text: "1" } as const;
  assert.equal(diffItems(sent, [first]).length, 1);
  assert.equal(diffItems(sent, [first]).length, 0);
  assert.deepEqual(diffItems(sent, [first, { ...first, id: "b" }]).map((item) => item.id), ["b"]);
});

test("tool output loses the wrapper meant for the model but keeps a failing exit code", () => {
  const wrap = (body: string) => `<UNTRUSTED_TOOL_OUTPUT origin="bash" tool_call_id="x" risk="low">\n${body}\n</UNTRUSTED_TOOL_OUTPUT>`;
  assert.equal(unwrapOutput(wrap("total 8\n[cwd: /workspace]\n[MIRAGE_COMPLETE exit=0]")), "total 8");
  assert.equal(unwrapOutput(wrap("old\n[cwd: /workspace]\n[DCPTN_COMPLETE exit=0]")), "old");
  assert.equal(unwrapOutput(wrap("nope\n[cwd: /workspace]\n[MIRAGE_COMPLETE exit=2]")), "nope\n[exit 2]");
  assert.equal(unwrapOutput(wrap("[ERROR] busy\n[MIRAGE_STATUS incomplete]")), "[ERROR] busy");
  assert.equal(unwrapOutput("<untrusted_tool_output>\n[]\n</untrusted_tool_output>"), "[]");
  assert.equal(unwrapOutput("plain [cwd: x] text"), "plain [cwd: x] text");
  assert.equal(unwrapOutput(wrap("[cwd: /workspace]\n[MIRAGE_COMPLETE exit=0]")), "");
});

test("a specialist keeps its identity once its session starts, so an open tab stays valid", () => {
  const messages = [ai("a1", "", [task("c1", "recon", "Scan alpha")])];
  const projection = createProjection({ values: { messages } }, 0);
  const [before] = specialists(projectItems(projection, true));
  applyEvent(projection, { id: "2000-0", event: "custom", data: event("s1", "subagent_start", 2, { prompt: "Scan alpha" }) });
  const after = specialists(projectItems(projection, true));
  assert.deepEqual(after.map((item) => item.id), [before.id]);
});

test("a failed run says why, without quoting the error", () => {
  const failed = (error: string) => runFailure({ tasks: [{ name: "model", error }] });
  assert.match(failed("RuntimeError('LLM proxy unreachable (APITimeoutError): Request timed out.')") ?? "", /did not finish its answer in time/);
  assert.match(failed("RuntimeError('LLM proxy unreachable (APIConnectionError)')") ?? "", /could not be reached/);
  const other = failed("ValueError('secret-value')") ?? "";
  assert.match(other, /error in the agent backend/);
  assert.doesNotMatch(other, /secret-value/);
  assert.equal(runFailure({ tasks: [{ name: "model", error: null }] }), null);
  assert.equal(runFailure(null), null);
});

test("the last run says how it ended, and nothing else about it", () => {
  const run = (run_id: string, status: string, minute: number) => ({ run_id, status, created_at: `2026-12-29T10:0${minute}:00Z`, updated_at: `2026-12-29T10:0${minute}:30Z`, kwargs: { proxy_api_key: "secret" } });
  assert.equal(lastRun([]), null);
  assert.deepEqual(lastRun([run("a", "success", 1), run("b", "error", 2)]), { id: "b", status: "error", endedAt: "2026-12-29T10:02:30Z" });
  assert.deepEqual(lastRun([run("b", "running", 2), run("a", "success", 1)]), { id: "b", status: "running", endedAt: null });
});
