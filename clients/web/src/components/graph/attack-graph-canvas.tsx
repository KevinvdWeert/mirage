"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Background, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { X } from "lucide-react";
import { MAP_COLUMNS, NODE_HEIGHT, NODE_WIDTH, type AttackMap, type MapKind, type MapNode } from "@/lib/attack-map";
import { planPath } from "@/lib/plan-graph";
import { useJson } from "@/lib/use-json";

type ItemNode = Node<{ item: MapNode; off: boolean; picked: boolean }, "item">;
type TitleNode = Node<{ title: string }, "title">;

function Item({ data: { item, off, picked } }: NodeProps<ItemNode>) {
  return (
    <div className="ws-map-node" data-kind={item.kind} data-status={item.status} data-off={off || undefined} data-picked={picked || undefined} title={item.title}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <strong>{item.title}</strong>
      {item.note && <small>{item.severity && <span className="ws-severity" data-severity={item.severity} />}{item.note}</small>}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}
const Title = ({ data }: NodeProps<TitleNode>) => <span className="ws-map-title">{data.title}</span>;
const nodeTypes = { item: Item, title: Title };

/** How one test hangs together: target, hosts, what was tried and what was found. */
export function AttackGraphCanvas({ engagementId }: { engagementId: string }) {
  const { data, error } = useJson<AttackMap>(`/api/engagements/${engagementId}/graph`, 20_000);
  const [picked, setPicked] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const { nodes, edges } = useMemo(() => {
    if (!data) return { nodes: [], edges: [] };
    const at = over ?? picked;
    const path = at ? planPath(data.edges, at) : null;
    const size = { width: NODE_WIDTH, height: NODE_HEIGHT };
    const top = Math.min(...data.nodes.map((node) => node.y)) - 44;
    const titles = new Map(data.nodes.map((node) => [node.kind, node.x]));
    const nodes: Array<ItemNode | TitleNode> = [
      ...[...titles].map(([kind, x]): TitleNode => ({ id: `title:${kind}`, type: "title", position: { x, y: top }, data: { title: MAP_COLUMNS[kind as MapKind] }, width: NODE_WIDTH, height: 24, selectable: false, focusable: false })),
      ...data.nodes.map((item): ItemNode => ({
        id: item.id, type: "item", position: { x: item.x, y: item.y }, ...size, ariaLabel: `${MAP_COLUMNS[item.kind]}: ${item.title}${item.note ? `, ${item.note}` : ""}`,
        data: { item, off: path !== null && !path.has(item.id), picked: item.id === picked },
      })),
    ];
    const edges: Edge[] = data.edges.map((edge) => ({
      id: `${edge.from} ${edge.to}`, source: edge.from, target: edge.to, focusable: false,
      className: path ? (path.has(edge.from) && path.has(edge.to) ? "ws-on" : "ws-off") : undefined,
    }));
    return { nodes, edges };
  }, [data, over, picked]);

  if (!data) return <p className="ws-empty">{error ?? "Loading"}</p>;
  const item = data.nodes.find((node) => node.id === picked);
  const ref = item?.id.slice(item.id.indexOf(":") + 1) ?? "";
  return (
    <div className="ws-stack">
      <div className="ws-lead">
        <p>{data.nodes.length > 1 ? "How this test hangs together: the hosts you may test, what the agent tried on them and what came out. Point at an item to follow its lines, or click it for details."
          : "This map shows the hosts you may test, what the agent tried on them and what came out. It fills itself as soon as the engagement has a scope and a plan."}</p>
      </div>
      <div className="ws-map">
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} colorMode="dark" fitView fitViewOptions={{ padding: 0.06, maxZoom: 1.1 }} minZoom={0.2} maxZoom={2}
          nodesDraggable={false} nodesConnectable={false} edgesFocusable={false} onPaneClick={() => setPicked(null)}
          onSelectionChange={({ nodes: selected }) => { const [first] = selected; if (first && first.type === "item") setPicked(first.id); }}
          onNodeClick={(_, node) => { if (node.type === "item") setPicked(node.id); }}
          onNodeMouseEnter={(_, node) => { if (node.type === "item") setOver(node.id); }} onNodeMouseLeave={() => setOver(null)}>
          <Background color="rgb(255 255 255 / 0.12)" gap={22} />
          <Controls showInteractive={false} />
        </ReactFlow>
        {item && (
          <aside className="ws-map-detail" aria-label="Details">
            <div><h2>{item.title}</h2><button type="button" className="ws-icon" aria-label="Close details" onClick={() => setPicked(null)}><X size={16} aria-hidden /></button></div>
            {item.note && <p>{item.severity && <span className="ws-severity" data-severity={item.severity} aria-hidden />} {item.note}</p>}
            {item.text && <p>{item.text}</p>}
            <dl className="ws-facts">{item.facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            {item.kind === "test" && <Link className="ws-link" href={`/workspace/${engagementId}?open=objective:${encodeURIComponent(ref)}`}>Open this objective</Link>}
            {item.kind === "finding" && <Link className="ws-link" href={`/workspace/${engagementId}?open=finding:${encodeURIComponent(ref)}`}>Open this finding</Link>}
          </aside>
        )}
      </div>
    </div>
  );
}
