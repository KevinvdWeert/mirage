"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import { DECLINED_REASON, isDeclined, PLAN_STATUS, planFocus, planStatus } from "@/lib/objectives";
import type { EngagementTimes } from "@/lib/engagement-times";
import { findingsOf } from "@/lib/finding-links";
import { orderPlan, placePlan, planPath, planStep } from "@/lib/plan-graph";
import { duration } from "@/lib/workspace-run/timeline";
import type { Objective } from "@/lib/workspace-run/types";

const ZOOM = [1, 1.5, 2.25, 3.5];
type FoundFinding = { id: string; severity: string };
const NO_FINDINGS: FoundFinding[] = [];
const QUIET_MS = 5 * 60_000;
const findingCount = (total: number) => `${total} finding${total === 1 ? "" : "s"}`;
const twoDigits = (value: number) => String(value).padStart(2, "0");

export function ObjectiveState({ objective }: { objective: Objective }) {
  const status = planStatus(objective);
  return <span className="ws-state" data-status={status}>{PLAN_STATUS[status]}</span>;
}

/** Drag to look around. A short press stays a click on what is below it. */
function useDragToPan(view: React.RefObject<HTMLDivElement | null>) {
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  return {
    onPointerDown(event: React.PointerEvent) {
      const box = view.current;
      if (!box || event.pointerType !== "mouse" || event.button !== 0) return;
      drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop, moved: false };
    },
    onPointerMove(event: React.PointerEvent) {
      const start = drag.current;
      const box = view.current;
      if (!start || !box) return;
      if (event.buttons === 0) { drag.current = null; return; }
      const x = event.clientX - start.x, y = event.clientY - start.y;
      if (!start.moved && Math.hypot(x, y) < 5) return;
      start.moved = true;
      box.scrollTo(start.left - x, start.top - y);
    },
    onClickCapture(event: React.MouseEvent) {
      if (drag.current?.moved) { event.preventDefault(); event.stopPropagation(); }
      drag.current = null;
    },
  };
}

export function PlanGraph({ objectives, findings = NO_FINDINGS, compact = false, marked = null, onMark, onSelect }: {
  objectives: Objective[]; findings?: FoundFinding[]; compact?: boolean; marked?: string | null; onMark?: (id: string | null) => void; onSelect?: (id: string) => void;
}) {
  const view = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(0);
  const [stop, setStop] = useState<string | null>(null);
  /** The middle of what is in view, as a part of the whole graph. */
  const middle = useRef(0.5);
  const order = useMemo(() => orderPlan(objectives), [objectives]);
  const plan = useMemo(() => placePlan(order, width * ZOOM[zoom], compact), [order, width, zoom, compact]);
  const larger = zoom + 1 < ZOOM.length && placePlan(order, width * ZOOM[zoom + 1], compact).width > plan.width + 1;
  const path = useMemo(() => (marked ? planPath(order.edges, marked) : null), [order, marked]);
  const pan = useDragToPan(view);
  const onPath = plan.edges.filter((edge) => path?.has(edge.from) && path.has(edge.to));
  const filled = objectives.length > 0;

  useLayoutEffect(() => {
    const box = view.current;
    if (!box) return;
    const measure = () => setWidth(box.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [filled]);

  useLayoutEffect(() => {
    const box = view.current;
    if (box) box.scrollLeft = middle.current * plan.width - box.clientWidth / 2;
  }, [zoom, plan.width]);

  useEffect(() => {
    const box = view.current;
    if (!box || compact) return;
    let turned = 0;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      turned += event.deltaY;
      if (Math.abs(turned) < 60) return;
      const closer = turned < 0;
      turned = 0;
      setZoom((level) => (closer ? (larger ? level + 1 : level) : Math.max(0, level - 1)));
    };
    box.addEventListener("wheel", wheel, { passive: false });
    return () => box.removeEventListener("wheel", wheel);
  }, [compact, filled, larger]);

  if (!filled) return <p className="ws-empty">No plan yet</p>;
  const first = plan.nodes.some((node) => node.objective.id === stop) ? stop : plan.nodes[0]?.objective.id;

  function press(event: React.KeyboardEvent, id: string) {
    const next = planStep(plan, id, event.key);
    if (next === null) return;
    event.preventDefault();
    view.current?.querySelector<HTMLElement>(`[data-objective="${CSS.escape(next)}"]`)?.focus();
  }

  return (
    <div className="ws-graph" data-compact={compact}>
      {!compact && (larger || zoom > 0) && (
        <div className="ws-graph-tools" role="group" aria-label="Zoom">
          <button type="button" className="ws-icon" aria-label="Zoom out" title="Zoom out" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}><ZoomOut size={16} aria-hidden /></button>
          <button type="button" className="ws-icon" aria-label="Fit the panel" title="Fit the panel" disabled={zoom === 0} onClick={() => setZoom(0)}><Maximize2 size={15} aria-hidden /></button>
          <button type="button" className="ws-icon" aria-label="Zoom in" title="Zoom in" disabled={!larger} onClick={() => setZoom(zoom + 1)}><ZoomIn size={16} aria-hidden /></button>
        </div>
      )}
      <div ref={view} className="ws-graph-view" data-pan={plan.width > width + 1} onScroll={(event) => { middle.current = (event.currentTarget.scrollLeft + event.currentTarget.clientWidth / 2) / plan.width; }} {...(compact ? {} : pan)}>
        {width > 0 && (
          <div className="ws-graph-plane" data-titles={plan.titles} data-path={path !== null} style={{ width: plan.width, height: plan.height }}>
            <svg width={plan.width} height={plan.height} aria-hidden>
              <g>{plan.edges.map((edge) => <path key={`${edge.from} ${edge.to}`} d={edge.path} />)}</g>
              <g data-on>{onPath.map((edge) => <path key={`${edge.from} ${edge.to}`} d={edge.path} />)}</g>
            </svg>
            {plan.nodes.map(({ objective, number, x, y }) => {
              const status = planStatus(objective);
              const place = { left: x, top: y, width: plan.nodeWidth, height: plan.nodeHeight };
              const found = findingsOf(objective, findings);
              const name = `${number}. ${objective.title} (${[PLAN_STATUS[status].toLowerCase(), ...(found.length ? [findingCount(found.length)] : [])].join(", ")})`;
              if (compact) return <span key={objective.id} className="ws-node" data-status={status} style={place} title={name} />;
              return (
                <button key={objective.id} type="button" className="ws-node" data-status={status} data-objective={objective.id} data-on={path?.has(objective.id) || undefined}
                  style={place} title={name} aria-label={name} tabIndex={objective.id === first ? 0 : -1} draggable={false}
                  onClick={() => onSelect?.(objective.id)} onKeyDown={(event) => press(event, objective.id)}
                  onFocus={() => { setStop(objective.id); onMark?.(objective.id); }} onBlur={() => onMark?.(null)}
                  onMouseEnter={() => onMark?.(objective.id)} onMouseLeave={() => onMark?.(null)}>
                  {plan.titles ? <span className="ws-node-title">{objective.title}</span> : number}
                  {found.length > 0 && <span className="ws-node-found"><span className="ws-severity" data-severity={found[0].severity} />{found.length}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

const FOCUS = { now: "Working on", next: "Up next:", waiting: "What is left waits for an objective that was not completed." };

export function Plan({ objectives, findings, times, running, onSelect }: {
  objectives: Objective[]; findings: FoundFinding[]; times: EngagementTimes | null; running: boolean; onSelect: (id: string) => void;
}) {
  const [marked, setMarked] = useState<string | null>(null);
  const ordered = useMemo(() => orderPlan(objectives).objectives, [objectives]);
  const numbers = new Map(ordered.map((objective, index) => [objective.id, index + 1]));
  const declined = ordered.filter(isDeclined);
  const focus = planFocus(ordered);
  const timeOf = (id: string) => duration(0, times?.objectives[id]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick), timer = setInterval(tick, 30_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [running]);
  const quiet = running && times?.lastActivity ? now - times.lastActivity : 0;
  return (
    <div className="ws-doc">
      <span className="ws-eyebrow">Operation plan</span>
      <h2>{objectives.filter((objective) => objective.status === "completed").length} of {objectives.length} objectives completed</h2>
      {focus && (
        <p className="ws-focus">
          {FOCUS[focus.state]}
          {focus.state !== "waiting" && <> <button type="button" className="ws-link" onClick={() => onSelect(focus.objectives[0].id)}>{focus.objectives[0].title}</button>{focus.objectives.length > 1 && ` and ${focus.objectives.length - 1} more`}</>}
          {focus.state === "now" && timeOf(focus.objectives[0].id) && <> · {timeOf(focus.objectives[0].id)}</>}
          {quiet > QUIET_MS && <span className="ws-quiet"> · No activity for {Math.floor(quiet / 60_000)} minutes</span>}
        </p>
      )}
      {declined.length > 0 && (
        <section className="ws-declined" aria-labelledby="ws-declined-title">
          <h3 id="ws-declined-title">{declined.length} not tested</h3>
          <p>{DECLINED_REASON} To reopen it, ask for it in the conversation.</p>
          <ul>{declined.map((objective) => <li key={objective.id}><button type="button" className="ws-link" onClick={() => onSelect(objective.id)}>{objective.title}</button></li>)}</ul>
        </section>
      )}
      <PlanGraph objectives={objectives} findings={findings} marked={marked} onMark={setMarked} onSelect={onSelect} />
      <div className="ws-list">
        {ordered.map((objective) => (
          <button key={objective.id} type="button" className="ws-card ws-line" data-marked={objective.id === marked || undefined} onClick={() => onSelect(objective.id)}
            onMouseEnter={() => setMarked(objective.id)} onMouseLeave={() => setMarked(null)}>
            <span className="ws-number">{twoDigits(numbers.get(objective.id) ?? 0)}</span>
            <span className="ws-line-text">{objective.title}</span>
            {findingsOf(objective, findings).slice(0, 1).map((worst) => <span key={worst.id} className="ws-found"><span className="ws-severity" data-severity={worst.severity} aria-hidden /> {findingCount(findingsOf(objective, findings).length)}</span>)}
            {timeOf(objective.id) && <span className="ws-took">{timeOf(objective.id)}</span>}
            <ObjectiveState objective={objective} />
            <ChevronRight size={16} aria-hidden />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Step through the plan without going back to it. */
export function ObjectiveNav({ objective, objectives, onSelect, onPlan }: { objective: Objective; objectives: Objective[]; onSelect: (id: string) => void; onPlan: () => void }) {
  const ordered = useMemo(() => orderPlan(objectives).objectives, [objectives]);
  const at = ordered.findIndex((entry) => entry.id === objective.id);
  const step = (to: Objective | undefined, label: string, Icon: LucideIcon) => (
    <button type="button" className="ws-icon" aria-label={label} title={to ? `${label}: ${to.title}` : label} disabled={!to} onClick={() => to && onSelect(to.id)}><Icon size={17} aria-hidden /></button>
  );
  return (
    <nav className="ws-step" aria-label="Objectives">
      <button type="button" className="ws-pill" onClick={onPlan}>Show the plan</button>
      <span>{at + 1} of {ordered.length}</span>
      {step(ordered[at - 1], "Previous objective", ChevronLeft)}
      {step(ordered[at + 1], "Next objective", ChevronRight)}
    </nav>
  );
}
