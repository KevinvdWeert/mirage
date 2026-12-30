"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUp, ChevronDown, FileSearch, House, ListChecks, MessageSquare, Play, ScanFace, Square, X, type LucideIcon } from "lucide-react";
import { worstFirst } from "@/lib/phone/home";
import { itemsOf } from "@/lib/phone/feed";
import type { Live, LiveState } from "@/lib/phone/live";
import { firstConversation, parsePlace, type Place, type Tab } from "@/lib/phone/place";
import { read } from "@/lib/phone/send";
import type { EngagementRow, EngagementStatus, SpecialistDetails, SpecialistLine, WaitingMessage } from "@/lib/phone/types";
import { currentActivity } from "@/lib/workspace-run/timeline";
import type { Objective, SpecialistItem } from "@/lib/workspace-run/types";
import { ChatLane, type LoadStep } from "../workspace/chat-lane";
import { Empty, FindingCard, FindingView, ObjectiveView, SpecialistView, type Finding } from "../workspace/panels";
import { Plan } from "../workspace/plan";
import { clockTime, type Notifications, useLive, useNotify, usePasskey, usePlace, useRead } from "./hooks";
import { Home } from "./home";
import { Menu } from "./menu";
import { ApprovalPanel, QuestionPanel } from "./requests";
import { Waiting } from "./waiting";

const REFRESH_MS = 15_000;
const TABS: Array<{ tab: Tab; name: string; icon: LucideIcon }> = [
  { tab: "home", name: "Home", icon: House }, { tab: "chat", name: "Chat", icon: MessageSquare }, { tab: "plan", name: "Plan", icon: ListChecks }, { tab: "findings", name: "Findings", icon: FileSearch },
];

/** Find the engagement to open, then follow it. */
export function Remote({ phone, onUnpaired }: { phone: string; onUnpaired: () => void }) {
  const { place, go, back } = usePlace();
  const { data, failed } = useRead<{ engagements: EngagementRow[] }>("/m/api/engagements", onUnpaired, REFRESH_MS * 4);
  const notifications = useNotify(onUnpaired);
  const engagements = data?.engagements;

  useEffect(() => {
    // A tap on a notification, while the app is open.
    const opened = ({ data: message }: MessageEvent<{ place?: unknown } | null>) => {
      const { engagement, conversation } = parsePlace(typeof message?.place === "string" ? message.place : "");
      if (engagement) go({ engagement, conversation, tab: "chat", open: null }, true);
    };
    navigator.serviceWorker?.addEventListener("message", opened);
    return () => navigator.serviceWorker?.removeEventListener("message", opened);
  }, [go]);

  const first = engagements?.[0]?.id;

  useEffect(() => {
    if (place.engagement || !engagements || !first) return;
    let current = true;
    // The backend works on one engagement at a time, and every engagement knows which.
    read<EngagementStatus>(`/m/api/engagements/${first}`).then((status) => engagements.find(({ name }) => name === status.activeEngagement)?.id, () => undefined)
      .then((active) => { if (current) go({ engagement: active ?? first }); });
    return () => { current = false; };
  }, [place.engagement, engagements, first, go]);

  if (place.engagement) return <Engagement key={place.engagement} phone={phone} notifications={notifications} engagement={place.engagement} engagements={engagements ?? []} place={place} go={go} back={back} onUnpaired={onUnpaired} />;
  return <main className="m-start"><p role="status">{engagements && !first ? "You have no engagements yet. Create the first one on the computer." : failed ? "The engagements could not be loaded. Trying again." : "Opening your workspace"}</p></main>;
}

interface EngagementProps extends ReturnType<typeof usePlace> { phone: string; notifications: Notifications; engagement: string; engagements: EngagementRow[]; onUnpaired: () => void }

function Engagement({ phone, notifications, engagement, engagements, place, go, back, onUnpaired }: EngagementProps) {
  const { conversation, tab, open } = place;
  const { live, state } = useLive(engagement, conversation, onUnpaired);
  const { status, feed, approvals, allowedRuns, fresh, seenAt, problem, error, busy, confirming } = state;
  /** The question or request that was put aside to read first. */
  const [later, setLater] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  /** The run that the operator is about to allow everything. */
  const [allowing, setAllowing] = useState<string | null>(null);

  useEffect(() => {
    const first = !conversation && status ? firstConversation(status.conversations) : null;
    if (first) go({ conversation: first });
  }, [conversation, status, go]);

  const items = useMemo(() => itemsOf(feed?.items ?? []), [feed?.items]);
  const running = feed?.running ?? false;
  const run = running ? feed?.runId ?? null : null;
  const allowed = run !== null && allowedRuns.includes(run);
  const looksAtWork = tab !== "chat" || open !== null;
  const base = `/m/api/engagements/${engagement}`;
  const { data: found, failed: findingsFailed } = useRead<{ findings: Finding[] }>(looksAtWork ? `${base}/findings` : null, onUnpaired, REFRESH_MS);
  // A conversation has the live plan; without one the plan comes from its file.
  const { data: saved } = useRead<{ objectives: Objective[] }>(looksAtWork && !feed?.objectives.length ? `${base}/plan` : null, onUnpaired, REFRESH_MS);
  const objectives = feed?.objectives.length ? feed.objectives : saved?.objectives ?? [];
  const findings = useMemo(() => worstFirst(found?.findings ?? []), [found]);

  const request = approvals[0] ?? feed?.question ?? null;
  const asks = request !== null;
  const activity = running ? currentActivity(items, objectives) : "";
  const elsewhere = !running && status?.conversations.some((entry) => entry.status === "busy" && entry.id !== conversation);
  const doing = !status ? "Connecting" : !fresh ? `${running ? "Was working" : "Last seen"} at ${clockTime(seenAt ?? 0)}` : asks ? "Waiting for you" : running ? `Working · ${activity}` : elsewhere ? "Working in another conversation" : feed?.failure ? "Stopped by an error" : feed?.canResume ? "Stopped, can resume" : "Not working";
  const show = (kind: "objective" | "finding" | "specialist", id: string) => go({ open: { kind, id } }, true);
  const last = items.at(-1);
  const shown = feed?.question && last?.kind === "agent" && last.text === feed.question.question ? items.slice(0, -1) : items;

  return (
    <>
      <header className="m-head">
        <button type="button" className="m-where" aria-haspopup="dialog" onClick={() => { if (open?.kind !== "menu") go({ open: { kind: "menu", id: "" } }, true); }}>
          <strong>{engagements.find(({ id }) => id === engagement)?.name ?? "Engagement"}<ChevronDown size={16} aria-label="Conversations and engagements" /></strong>
          <span className="m-doing" data-state={!fresh ? undefined : asks ? "asks" : running ? "running" : undefined} role="status"><i aria-hidden /><span>{doing}</span></span>
        </button>
        <button type="button" className="m-stop" disabled={!running || busy} onClick={() => setStopping(true)}><Square size={14} aria-hidden /> Stop</button>
      </header>
      {!fresh && <p className="m-old" role="status">{problem ?? "Updating."} {seenAt !== null && `What you see is from ${clockTime(seenAt)}.`}</p>}
      {error && <div className="ws-notice m-error" role="alert"><span>{error}</span><button type="button" className="ws-icon" aria-label="Dismiss" onClick={live.dismissError}><X size={18} aria-hidden /></button></div>}

      {allowed && <p className="m-allowed"><span>Everything is allowed until this run ends.</span><button type="button" disabled={busy} onClick={() => void live.allowRun(run, false)}>Ask again</button></p>}

      <div className="m-body">
        <main className="m-sheet">
          <div className="m-tab" data-hidden={looksAtWork || undefined} inert={looksAtWork}>
            <Chat key={conversation ?? "none"} live={live} state={state} items={shown} objectives={objectives} onSpecialist={(id) => show("specialist", id)} />
          </div>
          {!open && tab === "home" && <div className="m-tab m-scroll">
            <Home engagement={engagement} engagements={engagements} active={status?.activeEngagement ?? null} asks={status && !status.blocked ? status.asks : null} running={run !== null} allowed={allowed} busy={busy}
              objectives={objectives} planKnown={feed !== null || saved !== null} findings={findings} findingsState={found ? "known" : findingsFailed ? "failed" : "loading"}
              onAllow={(allow) => { if (allow) setAllowing(run); else if (run) void live.allowRun(run, false); }} onUnpaired={onUnpaired}
              onFinding={(id) => show("finding", id)} onObjective={(id) => show("objective", id)} onFindings={() => go({ tab: "findings" })} onPlan={() => go({ tab: "plan" })}
              onEngagement={(next) => go({ engagement: next, conversation: null, tab: "home", open: null })} />
          </div>}
          {!open && tab === "plan" && <div className="m-tab m-scroll">
            {objectives.length ? <Plan objectives={objectives} findings={findings} times={null} running={running} onSelect={(id) => show("objective", id)} /> : <div className="ws-doc"><Empty>{!feed && !saved ? "Loading" : "There is no plan yet."}</Empty></div>}
          </div>}
          {!open && tab === "findings" && <div className="m-tab m-scroll"><div className="ws-doc">
            <h2>{found ? `${findings.length} finding${findings.length === 1 ? "" : "s"}` : "Findings"}</h2>
            {!findings.length && <Empty>{found ? "The agent has not written any findings yet." : findingsFailed ? "The findings could not be loaded. Trying again." : "Loading"}</Empty>}
            <div className="ws-list">{findings.map((finding) => <FindingCard key={finding.id} finding={finding} onOpen={(id) => show("finding", id)} />)}</div>
          </div></div>}
          {open && <section key={`${open.kind}:${open.id}`} className="m-tab m-detail" aria-label="Details">
            <button type="button" className="m-back" onClick={back}><ArrowLeft size={18} aria-hidden /> Back</button>
            <div className="m-scroll">{detail(open)}</div>
          </section>}
        </main>

        <nav className="m-tabs" aria-label="Views">
          {TABS.map(({ tab: entry, name, icon: Icon }) => (
            <button key={entry} type="button" aria-current={entry === tab && open?.kind !== "menu" ? "page" : undefined} onClick={() => go({ tab: entry, open: null })}><Icon size={20} aria-hidden />{name}</button>
          ))}
        </nav>

        {request && (later === request.id
          ? <button type="button" className="m-waiting" onClick={() => setLater(null)}>{approvals.length ? "The agent needs your approval" : "The agent has a question"}<strong>Open</strong></button>
          : approvals[0] ? <ApprovalPanel key={approvals[0].id} approval={approvals[0]} waiting={approvals.length} busy={busy} onLater={() => setLater(request.id)} onDecide={(decision) => void live.decide(request.id, decision)} onAllowRun={run !== null && approvals[0].runId === run ? () => setAllowing(run) : undefined} />
            : feed?.question && <QuestionPanel key={feed.question.id} question={feed.question} busy={busy} onLater={() => setLater(request.id)} onAnswer={(answer) => void live.answer(request.id, answer)} />)}
      </div>
      {stopping && <StopDialog waiting={status?.waiting?.some((entry) => entry.conversation === conversation) ?? false} onClose={() => setStopping(false)} onStop={() => { setStopping(false); void live.halt(); }} />}
      {allowing !== null && <AllowDialog onClose={() => setAllowing(null)} onAllow={() => { setAllowing(null); void live.allowRun(allowing, true); }} />}
      {confirming && <ConfirmDialog onUnpaired={onUnpaired} onClose={live.confirmed} />}
    </>
  );

  function detail({ kind, id }: NonNullable<Place["open"]>): React.ReactNode {
    if (kind === "menu") return <Menu phone={phone} notifications={notifications} engagement={engagement} conversation={conversation} engagements={engagements} status={status} onUnpaired={onUnpaired}
      onEngagement={(next) => go({ engagement: next, conversation: next === engagement ? conversation : null, tab: "chat", open: null })} onConversation={(next) => go({ conversation: next, tab: "chat", open: null })} />;
    if (kind === "specialist") {
      const line = feed?.items.find((entry): entry is SpecialistLine => entry.kind === "specialist" && entry.id === id);
      return line ? <Specialist live={live} line={line} /> : <div className="ws-doc"><Empty>{feed ? "This specialist is not in the messages on screen." : "Loading"}</Empty></div>;
    }
    if (kind === "objective") {
      const objective = objectives.find((entry) => entry.id === id);
      return objective ? <ObjectiveView objective={objective} objectives={objectives} findings={findings} onSelect={(next) => go({ open: { kind, id: next } })} onFinding={(next) => show("finding", next)} onPlan={() => go({ tab: "plan", open: null })} />
        : <div className="ws-doc"><Empty>{feed || saved ? "This objective is not in the current plan." : "Loading"}</Empty></div>;
    }
    const finding = findings.find((entry) => entry.id === id);
    return finding ? <FindingView finding={finding} objectives={objectives} onObjective={(next) => show("objective", next)} /> : <div className="ws-doc"><Empty>{found ? "This finding is no longer available." : "Loading"}</Empty></div>;
  }
}

const stepLoader = (live: Live): LoadStep => async (id) => {
  const { args, result } = await live.step(id);
  return { input: args.find(({ name }) => name === "command")?.value ?? args.map(({ name, value }) => `${name}: ${value}`).join("\n"), output: result };
};

function Chat({ live, state, items, objectives, onSpecialist }: { live: Live; state: LiveState; items: ReturnType<typeof itemsOf>; objectives: Objective[]; onSpecialist: (id: string) => void }) {
  const { status, feed, problem, busy } = state;
  const load = useMemo(() => stepLoader(live), [live]);
  const empty = status && !status.conversations.length ? "This engagement has no conversations yet. Start the first one on the computer."
    : feed ? "This conversation has no messages yet." : problem ?? "Loading the conversation";
  return (
    <>
      <ChatLane items={items} objectives={objectives} onOpenSpecialist={onSpecialist} load={load} older={feed?.more ? { busy, load: () => void live.older() } : undefined} empty={<p className="ws-empty">{empty}</p>} />
      {feed && <Dock live={live} state={state} />}
    </>
  );
}

function Dock({ live, state: { status, feed, busy, approvals } }: { live: Live; state: LiveState }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const running = feed?.running ?? false;
  const mode = status?.conversations.find((entry) => live.follows(entry.id))?.mode;
  const blocked = status?.blocked ?? (mode === "red" && !status?.scopeReady ? "Red needs an enforced scope. Set it on the computer." : null);
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 160)}px`;
  }, [text]);

  async function send() {
    const value = text.trim();
    // Keep the draft when it was not sent.
    if (value && await (works ? live.wait(value) : live.message(value))) setText("");
  }
  async function change(message: WaitingMessage) {
    if (!await live.takeBack(message.id)) return;
    setText((draft) => [message.text, draft.trim()].filter(Boolean).join("\n\n"));
    input.current?.focus();
  }
  /** What is written now has to wait. */
  const works = running || approvals.length > 0;
  const canSend = !busy && !blocked && !feed?.question;
  const waiting = status?.waiting?.filter((entry) => live.follows(entry.conversation)) ?? [];
  return (
    <div className="ws-dock">
      {feed?.failure && <div className="ws-notice"><span>{feed.failure}</span></div>}
      {feed?.canResume && !running && !blocked && <button type="button" className="m-big" disabled={busy} onClick={() => void live.resume()}><Play size={16} aria-hidden /> Resume run</button>}
      <Waiting messages={waiting} busy={busy} onChange={(message) => void change(message)} onDelete={(message) => void live.takeBack(message.id)} />
      {blocked ? <p className="ws-empty m-blocked">{blocked}</p> : (
        <form className="ws-composer m-composer" onSubmit={(event) => { event.preventDefault(); if (canSend) void send(); }}>
          <textarea ref={input} rows={1} value={text} onChange={(event) => setText(event.target.value)} aria-label="Instruction for the agent" placeholder={feed?.question ? "Answer the question first" : works ? "Write the next instruction" : "Give the agent an instruction"} />
          <button type="submit" className="ws-send" aria-label={works ? "Send when the run ends" : "Send"} disabled={!canSend || !text.trim()}><ArrowUp size={20} aria-hidden /></button>
        </form>
      )}
    </div>
  );
}

function Specialist({ live, line }: { live: Live; line: SpecialistLine }) {
  const [details, setDetails] = useState<SpecialistDetails | "failed" | null>(null);
  const load = useMemo(() => stepLoader(live), [live]);
  useEffect(() => {
    let current = true;
    live.specialist(line.id).then((next) => { if (current) setDetails(next); }, () => { if (current) setDetails((last) => last ?? "failed"); });
    return () => { current = false; };
  }, [live, line.id, line.steps, line.status]);
  if (!details || details === "failed") return <div className="ws-doc"><Empty>{details ? "This specialist could not be loaded." : "Loading"}</Empty></div>;
  const [item] = itemsOf([line]);
  return <SpecialistView item={{ ...item as SpecialistItem, ...details }} load={load} />;
}

function StopDialog({ waiting, onStop, onClose }: { waiting: boolean; onStop: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="m-dialog" aria-labelledby="m-stop-title" onClose={onClose}>
      <h2 id="m-stop-title">Stop the run?</h2>
      <p>The agent stops where it is. {waiting ? "What you have waiting is then sent." : "You can resume the run later."}</p>
      <div className="m-request-actions">
        <button type="button" className="m-big" onClick={onClose}>Keep running</button>
        <button type="button" className="m-big" data-deny onClick={onStop}>Stop run</button>
      </div>
    </dialog>
  );
}

function AllowDialog({ onAllow, onClose }: { onAllow: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="m-dialog" aria-labelledby="m-allow-title" onClose={onClose}>
      <h2 id="m-allow-title">Allow everything in this run?</h2>
      <p>The agent no longer asks before it steals credentials, deletes data or makes an implant. The scope still counts. This ends with the run, and you can turn it off at any time.</p>
      <div className="m-request-actions">
        <button type="button" className="m-big" onClick={onClose}>Keep asking</button>
        <button type="button" className="m-big" data-warn onClick={onAllow}>Allow all</button>
      </div>
    </dialog>
  );
}

/** The phone asks for a face or finger only after a tap, so this has a button of its own. */
function ConfirmDialog({ onClose, onUnpaired }: { onClose: (done: boolean) => void; onUnpaired: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { state, problem, busy, confirm } = usePasskey(onUnpaired, () => onClose(true));
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="m-dialog" aria-labelledby="m-confirm-title" onClose={() => onClose(false)}>
      <h2 id="m-confirm-title">Is it you?</h2>
      <p>Confirm it with your face or fingerprint. Then it is sent.</p>
      {problem && <p className="ws-failure" role="alert">{problem} If this keeps failing, remove this phone on the computer and pair it again.</p>}
      <div className="m-request-actions">
        <button type="button" className="m-big" onClick={() => onClose(false)}>Cancel</button>
        <button type="button" className="m-big" data-strong disabled={busy || state === null} onClick={confirm}><ScanFace size={20} aria-hidden /> Confirm</button>
      </div>
    </dialog>
  );
}
