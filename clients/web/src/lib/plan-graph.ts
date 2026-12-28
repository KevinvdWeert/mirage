import { planLayers } from "./workspace-run/timeline";
import type { Objective } from "./workspace-run/types";

/** Room for an objective, or a lane for lines that pass a column. */
interface Cell { key: string; objective: Objective | null }
export interface PlanEdge { from: string; to: string }
export interface PlanOrder { columns: Cell[][]; edges: PlanEdge[]; objectives: Objective[] }

export interface PlacedNode { objective: Objective; number: number; x: number; y: number }
export interface PlacedEdge extends PlanEdge { path: string }
export interface PlacedPlan { width: number; height: number; nodeWidth: number; nodeHeight: number; titles: boolean; nodes: PlacedNode[]; edges: PlacedEdge[] }

const parentsOf = (objective: Objective, column: Map<string, number>) => {
  const own = column.get(objective.id) ?? 0;
  return [...new Set(objective.blocked_by)].filter((id) => (column.get(id) ?? Infinity) < own);
};

/** Everything an objective waits for, directly or not, and everything behind it. */
export function planPath(edges: PlanEdge[], id: string): Set<string> {
  const path = new Set([id]);
  const walk = (start: string, next: (edge: PlanEdge, at: string) => string | null) => {
    for (const edge of edges) {
      const found = next(edge, start);
      if (found !== null && !path.has(found)) { path.add(found); walk(found, next); }
    }
  };
  walk(id, (edge, at) => (edge.to === at ? edge.from : null));
  walk(id, (edge, at) => (edge.from === at ? edge.to : null));
  return path;
}

/** Columns from first to last, without lines that another line already implies. */
export function orderPlan(objectives: Objective[]): PlanOrder {
  const layers = planLayers(objectives);
  const column = new Map(layers.flatMap((layer, index) => layer.map((objective) => [objective.id, index] as const)));
  const parents = new Map(objectives.map((objective) => [objective.id, parentsOf(objective, column)]));
  const ancestors = new Map<string, Set<string>>();
  for (const objective of layers.flat()) {
    const direct = parents.get(objective.id) ?? [];
    ancestors.set(objective.id, new Set(direct.flatMap((id) => [id, ...(ancestors.get(id) ?? [])])));
  }
  const edges = objectives.flatMap((objective) => {
    const direct = parents.get(objective.id) ?? [];
    return direct.filter((id) => !direct.some((other) => ancestors.get(other)?.has(id))).map((from) => ({ from, to: objective.id }));
  });

  const rank = (objective: Objective) => objective.priority ?? 99;
  const columns: Cell[][] = layers.map((layer) => [...layer].sort((a, b) => rank(a) - rank(b)).map((objective) => ({ key: objective.id, objective })));
  const before = new Map<string, Set<string>>();
  const link = (from: string, to: string) => before.set(to, (before.get(to) ?? new Set()).add(from));
  for (const { from, to } of edges) {
    let previous = from;
    for (let index = (column.get(from) ?? 0) + 1; index < (column.get(to) ?? 0); index++) {
      const key = laneKey(to, index);
      if (!columns[index].some((cell) => cell.key === key)) columns[index].push({ key, objective: null });
      link(previous, key);
      previous = key;
    }
    link(previous, to);
  }

  // Put everything near what it follows from, so fewer lines cross.
  const height = new Map<string, number>();
  for (const cells of columns) {
    const wanted = new Map(cells.map((cell) => {
      const near = [...(before.get(cell.key) ?? [])].map((key) => height.get(key) ?? 0.5);
      return [cell.key, near.length ? near.reduce((sum, value) => sum + value, 0) / near.length : 0.5];
    }));
    cells.sort((a, b) => (wanted.get(a.key) ?? 0) - (wanted.get(b.key) ?? 0));
    cells.forEach((cell, index) => height.set(cell.key, (index + 0.5) / cells.length));
  }
  return { columns, edges, objectives: columns.flat().flatMap((cell) => cell.objective ?? []) };
}

const laneKey = (to: string, index: number) => `${to}@${index}`;
const LANE = 10;

/** Fit the plan in `width`. Titles make way for numbers when it gets narrow. */
export function placePlan(order: PlanOrder, width: number, compact = false): PlacedPlan {
  const count = Math.max(order.columns.length, 1);
  const gap = compact ? 18 : Math.min(26, Math.max(16, (width / count) * 0.18));
  const room = (width - (count - 1) * gap) / count;
  const titles = !compact && room >= 116;
  const nodeWidth = titles ? Math.min(190, room) : compact ? 34 : 40;
  const nodeHeight = titles ? 92 : compact ? 21 : 30;
  const space = 9;
  // Spread the columns over the width, but never closer than the smallest gap.
  const step = nodeWidth + (count > 1 ? Math.min(compact ? 18 : 60, Math.max(compact ? 10 : 16, (width - count * nodeWidth) / (count - 1))) : 0);

  const size = (cell: Cell) => (cell.objective ? nodeHeight : LANE);
  const tall = order.columns.map((cells) => cells.reduce((sum, cell) => sum + size(cell), (cells.length - 1) * space));
  const height = Math.max(0, ...tall);
  const middle = new Map<string, { x: number; y: number }>();
  const nodes: PlacedNode[] = [];
  order.columns.forEach((cells, index) => {
    let y = (height - tall[index]) / 2;
    for (const cell of cells) {
      const x = index * step;
      middle.set(cell.key, { x, y: y + size(cell) / 2 });
      if (cell.objective) nodes.push({ objective: cell.objective, number: nodes.length + 1, x, y });
      y += size(cell) + space;
    }
  });

  const column = new Map(order.columns.flatMap((cells, index) => cells.map((cell) => [cell.key, index] as const)));
  const round = (value: number) => Math.round(value * 10) / 10;
  const edges = order.edges.flatMap(({ from, to }) => {
    const start = middle.get(from);
    if (!start) return [];
    let x = start.x + nodeWidth, y = start.y;
    let path = `M${round(x)} ${round(y)}`;
    for (let index = (column.get(from) ?? 0) + 1; index <= (column.get(to) ?? 0); index++) {
      const last = index === column.get(to);
      const next = middle.get(last ? to : laneKey(to, index));
      if (!next) return [];
      const half = (next.x - x) / 2;
      path += `C${round(x + half)} ${round(y)} ${round(next.x - half)} ${round(next.y)} ${round(next.x)} ${round(next.y)}`;
      if (!last) path += `H${round(next.x + nodeWidth)}`;
      x = next.x + nodeWidth; y = next.y;
    }
    return [{ from, to, path }];
  });
  return { width: (count - 1) * step + nodeWidth, height, nodeWidth, nodeHeight, titles, nodes, edges };
}

/** The objective an arrow key leads to: along the lines first, then nearby. */
export function planStep(plan: PlacedPlan, id: string, key: string): string | null {
  const at = plan.nodes.find((node) => node.objective.id === id);
  if (!at) return null;
  if (key === "Home") return plan.nodes[0].objective.id;
  if (key === "End") return plan.nodes[plan.nodes.length - 1].objective.id;
  const nearest = (nodes: PlacedNode[]) => [...nodes].sort((a, b) => Math.abs(a.y - at.y) - Math.abs(b.y - at.y))[0]?.objective.id ?? null;
  if (key === "ArrowUp" || key === "ArrowDown") {
    const side = plan.nodes.filter((node) => node.x === at.x && (key === "ArrowUp" ? node.y < at.y : node.y > at.y));
    return nearest(side);
  }
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  const forward = key === "ArrowRight";
  const linked = new Set(plan.edges.flatMap((edge) => (forward ? (edge.from === id ? [edge.to] : []) : edge.to === id ? [edge.from] : [])));
  if (linked.size) return nearest(plan.nodes.filter((node) => linked.has(node.objective.id)));
  const beyond = plan.nodes.filter((node) => (forward ? node.x > at.x : node.x < at.x)).map((node) => node.x);
  if (!beyond.length) return null;
  const column = forward ? Math.min(...beyond) : Math.max(...beyond);
  return nearest(plan.nodes.filter((node) => node.x === column));
}
