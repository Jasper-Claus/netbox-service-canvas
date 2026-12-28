/**
 * Pure helpers (no React) for converting between the backend layout, React Flow nodes/edges and the
 * diff-only layout payload. Covered by graph.test.ts.
 */
import { lanes, type Side } from './ends';
import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type {
  EdgeStyle,
  EdgeStyles,
  Flow,
  GraphEdges,
  GraphResponse,
  InCluster,
  LayoutPayload,
  ObjectDescriptor,
  MemberOf,
  PartOf,
  Portal,
  RunsOn,
  Cable,
  SnapGroup,
  SnapNode,
  SnapNote,
  Snapshot,
  Point,
} from './types';

export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 64;
export const GROUP_PREFIX = 'group:';
export const NOTE_PREFIX = 'note:';
export const NOTE_WIDTH = 220;
export const NOTE_HEIGHT = 140;

export type ObjectNodeData = {
  kind: 'object';
  key: string;
  dbId: number | null;
  desc: ObjectDescriptor | null;
  focused?: boolean;
  /** Networks: colour (rrggbb) of the node and its "member of" lines on this canvas; empty = default. */
  color?: string;
  /** Display only: the object was added or changed since the revision being compared. */
  diff?: 'added' | 'changed';
};

export type GroupNodeData = {
  kind: 'group';
  clientKey: string;
  dbId: number | null;
  name: string;
  color: string;
  /** Drawn as a compact box; its objects are hidden. */
  collapsed?: boolean;
  /** Set for display only: number of objects hidden in the collapsed group and the worst impact among them. */
  hiddenCount?: number;
  impact?: ImpactRole;
};

export type NoteNodeData = {
  kind: 'note';
  clientKey: string;
  dbId: number | null;
  text: string;
  color: string;
};

/** Impact analysis highlight of a node: the analysed object, directly or indirectly affected, or unaffected. */
export type ImpactRole = 'root' | 'direct' | 'indirect' | 'unreachable' | 'degraded' | 'none';

export type ObjectNode = Node<ObjectNodeData & { impact?: ImpactRole }, 'object'>;
export type GroupNode = Node<GroupNodeData, 'group'>;
export type NoteNode = Node<NoteNodeData, 'note'>;
export type CanvasNode = ObjectNode | GroupNode | NoteNode;

export type FlowEdgeData =
  | { kind: 'flow'; flow: Flow; points: EdgeStyle['points']; color?: string; line?: EdgeStyle['line']; animate?: boolean; from?: Side; to?: Side; lane?: number; step?: number }
  | ({ kind: 'runs_on'; runsOn: RunsOn } & DerivedRoute)
  | ({ kind: 'part_of'; partOf: PartOf } & DerivedRoute)
  | ({ kind: 'member_of'; memberOf: MemberOf } & DerivedRoute)
  | ({ kind: 'in_cluster'; inCluster: InCluster } & DerivedRoute)
  | { kind: 'portal'; portal: Portal; flow: Flow; points: EdgeStyle['points']; color?: string; line?: EdgeStyle['line']; animate?: boolean; from?: Side; to?: Side; lane?: number; step?: number }
  | ({ kind: 'cable'; cable: Cable } & DerivedRoute);
export type CanvasEdge = Edge<FlowEdgeData & Faded>;

/** Route of a derived line (cable, "runs on", "part of", "member of") stored by the auto layout; none = facing sides. */
export type DerivedRoute = { points?: Point[]; from?: Side; to?: Side };

/** Display only: the line is faded (hover highlight or impact view), so are its labels drawn outside the SVG. */
export type Faded = { faded?: boolean };

/** Style keys of derived lines in Canvas.edge_styles are their edge ids ("cable:1-2", "runs_on:ipam.service:3", …). */
export const DERIVED_STYLE_KEY = /^(cable|runs_on|part_of|member_of|resolves_to|in_cluster|k8s_node):[\w.:-]{1,200}$/;

/** Key of an edge in Canvas.edge_styles: the connection id for connection and portal lines, else the edge id. */
export function styleKeyOf(edge: CanvasEdge): string | null {
  const data = edge.data;
  if (!data) return null;
  if (data.kind === 'flow' || data.kind === 'portal') return String(data.flow.id);
  return DERIVED_STYLE_KEY.test(edge.id) ? edge.id : null;
}

/**
 * A derived line along its stored route (if any). Cables are drawn by the editable cable edge (bend points, sides,
 * port names at the ends), the other derived lines by the plain link edge.
 */
function withRoute(edge: CanvasEdge, style?: EdgeStyle): CanvasEdge {
  const cable = edge.data?.kind === 'cable';
  const route = style?.points?.length || style?.from || style?.to
    ? { points: style.points ?? [], from: style.from, to: style.to }
    : {};
  return { ...edge, type: cable ? 'cable' : 'link', data: { ...edge.data, ...route } as FlowEdgeData };
}

// ---------------------------------------------------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------------------------------------------------

export function makeKey(label: string, id: number): string {
  return `${label}:${id}`;
}

export function parseKey(key: string): { label: string; id: number } | null {
  const i = key.lastIndexOf(':');
  if (i <= 0) return null;
  const id = Number(key.slice(i + 1));
  if (!Number.isInteger(id) || id <= 0) return null;
  return { label: key.slice(0, i), id };
}

export function groupNodeId(clientKey: string): string {
  return GROUP_PREFIX + clientKey;
}

export function isGroupNode(node: CanvasNode): node is GroupNode {
  return node.type === 'group';
}

export function isObjectNode(node: CanvasNode): node is ObjectNode {
  return node.type === 'object';
}

export function isNoteNode(node: CanvasNode): node is NoteNode {
  return node.type === 'note';
}

export function noteNodeId(clientKey: string): string {
  return NOTE_PREFIX + clientKey;
}

export const APPLICATION_LABEL = 'netbox_service_canvas.application';

export const LABEL_TO_TYPE: Record<string, ObjectDescriptor['type']> = {
  'dcim.device': 'device',
  'virtualization.virtualmachine': 'virtualmachine',
  'ipam.service': 'service',
  [APPLICATION_LABEL]: 'application',
  'ipam.prefix': 'prefix',
  'ipam.vlan': 'vlan',
  'ipam.ipaddress': 'ipaddress',
  'circuits.circuit': 'circuit',
  'netbox_service_canvas.canvas': 'canvas',
  'netbox_vitalqip.dnsrecord': 'dnsrecord',
  'netbox_endpoints.endpoint': 'endpoint',
  'virtualization.cluster': 'cluster',
};

/** Kubernetes clusters, nodes and namespaces kept as custom objects (netbox-custom-objects); one model per type. */
export function isCustomObjectKey(key: string): boolean {
  return key.startsWith('netbox_custom_objects.');
}

/** Virtualization cluster keys. */
export function isClusterKey(key: string): boolean {
  return key.startsWith('virtualization.cluster:');
}

/** DNS record keys (netbox-vitalqip). */
export function isDnsRecordKey(key: string): boolean {
  return key.startsWith('netbox_vitalqip.dnsrecord:');
}

/** Prefix and VLAN keys. */
export function isNetworkKey(key: string): boolean {
  return key.startsWith('ipam.prefix:') || key.startsWith('ipam.vlan:');
}

// ---------------------------------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------------------------------

export function snap(value: number, grid: number): number {
  if (!grid) return Math.round(value * 100) / 100;
  return Math.round(value / grid) * grid;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function nodeSize(node: CanvasNode): { width: number; height: number } {
  // Explicit sizes (groups) win over measured ones, which lag one render behind after a resize or auto-layout
  const width = node.width ?? (node.style?.width as number | undefined) ?? node.measured?.width ?? NODE_WIDTH;
  const height = node.height ?? (node.style?.height as number | undefined) ?? node.measured?.height ?? NODE_HEIGHT;
  return { width, height };
}

/** Absolute position of a node, following its parent chain. */
export function absolutePosition(node: CanvasNode, byId: Map<string, CanvasNode>): { x: number; y: number } {
  let x = node.position.x;
  let y = node.position.y;
  let parent = node.parentId ? byId.get(node.parentId) : undefined;
  while (parent) {
    x += parent.position.x;
    y += parent.position.y;
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  return { x, y };
}

export function containsCenter(group: Rect, node: Rect): boolean {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  return cx >= group.x && cx <= group.x + group.width && cy >= group.y && cy <= group.y + group.height;
}

/**
 * React Flow requires parents to precede their children in the node array.
 */
export function sortParentsFirst<T extends CanvasNode>(nodes: T[]): T[] {
  return [...nodes].sort((a, b) => Number(isObjectNode(a)) - Number(isObjectNode(b)));
}

/**
 * Re-parent a node into (or out of) a group, keeping its absolute position.
 */
export function reparent(nodes: CanvasNode[], nodeId: string, groupId: string | null): CanvasNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const node = byId.get(nodeId);
  if (!node || (node.parentId ?? null) === groupId) return nodes;
  const abs = absolutePosition(node, byId);
  let position = abs;
  if (groupId) {
    const group = byId.get(groupId);
    if (!group) return nodes;
    const gAbs = absolutePosition(group, byId);
    position = { x: abs.x - gAbs.x, y: abs.y - gAbs.y };
  }
  return sortParentsFirst(
    nodes.map((n) =>
      n.id === nodeId ? ({ ...n, position, parentId: groupId ?? undefined, extent: undefined } as CanvasNode) : n,
    ),
  );
}

/** Find the group whose area contains the centre of the given (absolute) node rect. Smallest group wins. */
export function findGroupAt(nodes: CanvasNode[], rect: Rect): GroupNode | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let best: GroupNode | null = null;
  let bestArea = Infinity;
  for (const n of nodes) {
    // A collapsed group is drawn small: nothing is dropped into its (hidden) area
    if (!isGroupNode(n) || n.data.collapsed) continue;
    const pos = absolutePosition(n, byId);
    const size = nodeSize(n);
    const area = size.width * size.height;
    if (containsCenter({ ...pos, ...size }, rect) && area < bestArea) {
      best = n;
      bestArea = area;
    }
  }
  return best;
}

/** Height of a collapsed group: its title bar with the number of hidden objects. */
export const COLLAPSED_GROUP_HEIGHT = 48;

const ROLE_RANK: Record<ImpactRole, number> = { root: 5, direct: 4, indirect: 3, unreachable: 2, degraded: 1, none: 0 };

/**
 * Collapsed groups as drawn: the group shrinks to its title bar and everything inside (also nested groups) is hidden.
 * The group shows how many objects it hides and the worst impact among them. Display only: the stored size, positions
 * and membership stay as they are, so expanding restores the drawing.
 */
export function collapseGroups(nodes: CanvasNode[], roleOf?: (key: string) => ImpactRole | undefined): CanvasNode[] {
  const collapsed = new Set(nodes.filter((n) => isGroupNode(n) && n.data.collapsed).map((n) => n.id));
  if (!collapsed.size) return nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  /** The outermost collapsed group a node is hidden in, or null. */
  const hiddenIn = (n: CanvasNode): string | null => {
    let found: string | null = null;
    for (let p = n.parentId ? byId.get(n.parentId) : undefined; p; p = p.parentId ? byId.get(p.parentId) : undefined) {
      if (collapsed.has(p.id)) found = p.id;
    }
    return found;
  };
  const count = new Map<string, number>();
  const worst = new Map<string, ImpactRole>();
  const hidden = new Set<string>();
  for (const n of nodes) {
    const group = hiddenIn(n);
    if (!group) continue;
    hidden.add(n.id);
    if (!isObjectNode(n)) continue;
    count.set(group, (count.get(group) ?? 0) + 1);
    const role = roleOf?.(n.data.key);
    if (role && role !== 'none' && ROLE_RANK[role] > ROLE_RANK[worst.get(group) ?? 'none']) worst.set(group, role);
  }
  return nodes.map((n) => {
    if (hidden.has(n.id)) return { ...n, hidden: true };
    if (!isGroupNode(n) || !collapsed.has(n.id)) return n;
    const { width } = nodeSize(n);
    return {
      ...n,
      height: COLLAPSED_GROUP_HEIGHT,
      style: { ...n.style, width, height: COLLAPSED_GROUP_HEIGHT },
      data: { ...n.data, hiddenCount: count.get(n.id) ?? 0, impact: worst.get(n.id) },
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Backend -> React Flow
// ---------------------------------------------------------------------------------------------------------------------

let groupCounter = 0;
export function newGroupKey(): string {
  groupCounter += 1;
  return `new-${Date.now().toString(36)}-${groupCounter}`;
}

export function groupKeyForDb(id: number): string {
  return `db-${id}`;
}

/** Client keys of notes share the generator of groups; both only need to be unique within the page. */
export const newNoteKey = newGroupKey;
export const noteKeyForDb = groupKeyForDb;

export function buildNodes(graph: GraphResponse, grid: number): CanvasNode[] {
  const groups: GroupNode[] = graph.groups.map((g) => ({
    id: groupNodeId(groupKeyForDb(g.id)),
    type: 'group',
    position: { x: g.x, y: g.y },
    style: { width: g.width, height: g.height },
    width: g.width,
    height: g.height,
    zIndex: -1,
    data: {
      kind: 'group', clientKey: groupKeyForDb(g.id), dbId: g.id, name: g.name, color: g.color, collapsed: !!g.collapsed,
    },
  }));
  const objects: ObjectNode[] = graph.nodes.map((n) => {
    const key = makeKey(n.object_type, n.object_id);
    return {
      id: key,
      type: 'object',
      position: { x: snap(n.x, grid), y: snap(n.y, grid) },
      parentId: n.group ? groupNodeId(groupKeyForDb(n.group)) : undefined,
      // Resized nodes keep their size; others size to their content (NODE_WIDTH wide)
      ...(n.width && n.height ? { width: n.width, height: n.height, style: { width: n.width, height: n.height } } : {}),
      data: { kind: 'object', key, dbId: n.id, desc: graph.objects[key] ?? null, color: n.color || '' },
    };
  });
  const notes: NoteNode[] = (graph.notes ?? []).map((n) => ({
    id: noteNodeId(noteKeyForDb(n.id)),
    type: 'note',
    position: { x: n.x, y: n.y },
    style: { width: n.width, height: n.height },
    width: n.width,
    height: n.height,
    data: { kind: 'note', clientKey: noteKeyForDb(n.id), dbId: n.id, text: n.text, color: n.color },
  }));
  return [...groups, ...notes, ...objects];
}

const STATUS_COLORS: Record<string, string> = {
  active: '#2fb344',
  planned: '#17a2b8',
  disabled: '#9aa0ac',
};

export function flowLabel(flow: Flow): string {
  const parts = [flow.protocol_label || flow.protocol.toUpperCase()];
  if (flow.port) parts.push(String(flow.port));
  let label = parts.join(' ');
  if (flow.data_description) label += ` · ${flow.data_description}`;
  return label;
}

/** z-index of connection lines: above every node, including nodes inside groups. */
export const EDGE_FRONT = 1000;

export function flowEdge(flow: Flow, style?: EdgeStyle, lane = 0): CanvasEdge {
  const color = style?.color ? `#${style.color}` : (STATUS_COLORS[flow.status] ?? STATUS_COLORS.active);
  const marker = { type: MarkerType.ArrowClosed, color, width: 18, height: 18 };
  const moving = !!style?.animate && flow.status !== 'disabled';
  const motion = moving ? (flow.direction === 'bi' ? ' nsc-edge-pulse' : ' nsc-edge-animate') : '';
  return {
    id: `flow:${flow.id}`,
    source: flow.source,
    target: flow.target,
    type: 'flow',
    label: style?.step ? `${style.step}. ${flowLabel(flow)}` : flowLabel(flow),
    className: `nsc-edge-flow nsc-edge-${flow.status}${flow.kind === 'proxy' ? ' nsc-edge-proxy' : ''}${motion}`,
    style: {
      stroke: color,
      strokeWidth: 2,
      strokeDasharray: flow.status === 'planned' ? '6 4' : flow.status === 'disabled' ? '2 4' : motion === ' nsc-edge-animate' ? '8 4' : undefined,
    },
    markerEnd: marker,
    markerStart: flow.direction === 'bi' ? marker : undefined,
    animated: false,
    deletable: false,
    // In front of the boxes, so arrowheads and lines are never hidden behind a node (or a node inside a group)
    zIndex: EDGE_FRONT,
    data: {
      kind: 'flow', flow, points: style?.points ?? [], color: style?.color, line: style?.line, animate: style?.animate,
      from: style?.from, to: style?.to, lane, step: style?.step,
    },
  };
}

export function runsOnEdge(r: RunsOn): CanvasEdge {
  return {
    id: r.id,
    source: r.source,
    target: r.target,
    type: 'straight',
    className: 'nsc-edge-runs-on',
    style: { strokeDasharray: '4 4', strokeWidth: 1.5 },
    selectable: true,
    focusable: false,
    deletable: false,
    data: { kind: 'runs_on', runsOn: r },
  };
}

export function partOfEdge(p: PartOf): CanvasEdge {
  return {
    id: p.id,
    source: p.source,
    target: p.target,
    type: 'straight',
    className: 'nsc-edge-part-of',
    style: { strokeDasharray: '1 5', strokeWidth: 2.5, strokeLinecap: 'round' },
    selectable: true,
    focusable: false,
    deletable: false,
    data: { kind: 'part_of', partOf: p },
  };
}

export function memberOfEdge(m: MemberOf, color?: string): CanvasEdge {
  return {
    id: m.id,
    source: m.source,
    target: m.target,
    type: 'straight',
    className: `nsc-edge-member-of${m.overlay ? ' nsc-edge-overlay' : ''}`,
    // The network's colour on this canvas; overlays (VPN) are dashed
    style: {
      strokeWidth: 1.5,
      ...(color ? { stroke: `#${color}` } : {}),
      ...(m.overlay ? { strokeDasharray: '5 4' } : {}),
    },
    selectable: true,
    focusable: false,
    deletable: false,
    data: { kind: 'member_of', memberOf: m },
  };
}

export function inClusterEdge(c: InCluster): CanvasEdge {
  return {
    id: c.id,
    source: c.source,
    target: c.target,
    type: 'straight',
    className: 'nsc-edge-in-cluster',
    style: { strokeDasharray: '6 3', strokeWidth: 1.5 },
    selectable: true,
    focusable: false,
    deletable: false,
    data: { kind: 'in_cluster', inCluster: c },
  };
}

/**
 * A connection to an object on a linked canvas, drawn to the canvas node: "↗ far name · protocol port". Its look (bend
 * points, sides, shape, color) is stored like a connection line's, under the connection id: the far object is not on
 * this canvas, so the id is free here.
 */
export function portalEdge(p: Portal, style?: EdgeStyle, lane = 0): CanvasEdge {
  const color = style?.color ? `#${style.color}` : (STATUS_COLORS[p.flow.status] ?? STATUS_COLORS.active);
  const marker = { type: MarkerType.ArrowClosed, color, width: 16, height: 16 };
  return {
    id: p.id,
    source: p.source,
    target: p.target,
    type: 'portal',
    className: 'nsc-edge-portal',
    label: `↗ ${p.far_name} · ${flowLabel(p.flow)}`,
    labelBgPadding: [4, 2] as [number, number],
    labelBgBorderRadius: 3,
    style: { stroke: color, strokeWidth: 2, strokeDasharray: '10 5' },
    markerEnd: marker,
    markerStart: p.flow.direction === 'bi' ? marker : undefined,
    focusable: false,
    zIndex: EDGE_FRONT,
    deletable: false,
    data: {
      kind: 'portal', portal: p, flow: p.flow, points: style?.points ?? [], color: style?.color, line: style?.line,
      from: style?.from, to: style?.to, lane,
    },
  };
}

/** Label of a cable edge: the interfaces at both ends, "+n" for further links between the same devices. */
export function cableLabel(cable: Cable): string {
  if (!cable.interfaces.length) return '';
  const [a, b] = cable.interfaces[0];
  const more = cable.interfaces.length - 1;
  return `${a} ↔ ${b}${more > 0 ? ` +${more}` : ''}`;
}

export function cableEdge(c: Cable): CanvasEdge {
  return {
    id: c.id,
    source: c.source,
    target: c.target,
    type: 'straight',
    className: `nsc-edge-cable${c.active ? '' : ' nsc-edge-cable-inactive'}`,
    style: {
      strokeWidth: 3,
      ...(c.color && /^[0-9a-f]{6}$/i.test(c.color) ? { stroke: `#${c.color}` } : {}),
      ...(c.active ? {} : { strokeDasharray: '8 4' }),
    },
    label: cableLabel(c),
    labelBgPadding: [4, 2] as [number, number],
    labelBgBorderRadius: 3,
    selectable: true,
    focusable: false,
    deletable: false,
    data: { kind: 'cable', cable: c },
  };
}

export function buildEdges(
  edges: GraphEdges,
  present: Set<string>,
  options: { showRunsOn: boolean; showCables?: boolean } = { showRunsOn: true },
  styles: EdgeStyles = {},
  /** Colours of network nodes on this canvas (key -> rrggbb), used for their "member of" lines. */
  networkColors: Map<string, string> = new Map(),
): CanvasEdge[] {
  const result: CanvasEdge[] = [];
  if (options.showCables ?? true) {
    for (const c of edges.cables ?? []) {
      if (present.has(c.source) && present.has(c.target)) result.push(withRoute(cableEdge(c), styles[c.id]));
    }
  }
  if (options.showRunsOn) {
    for (const r of edges.runs_on) {
      if (present.has(r.source) && present.has(r.target)) result.push(withRoute(runsOnEdge(r), styles[r.id]));
    }
    for (const p of edges.part_of ?? []) {
      if (present.has(p.source) && present.has(p.target)) result.push(withRoute(partOfEdge(p), styles[p.id]));
    }
    for (const m of edges.member_of ?? []) {
      if (present.has(m.source) && present.has(m.target)) result.push(withRoute(memberOfEdge(m, networkColors.get(m.target)), styles[m.id]));
    }
    for (const c of edges.in_cluster ?? []) {
      if (present.has(c.source) && present.has(c.target)) result.push(withRoute(inClusterEdge(c), styles[c.id]));
    }
  }
  // Several connections between the same two boxes are drawn side by side
  const shown = edges.flows.filter((f) => present.has(f.source) && present.has(f.target));
  const lane = lanes(shown.map((f) => ({ id: String(f.id), source: f.source, target: f.target })));
  for (const f of shown) result.push(flowEdge(f, styles[String(f.id)], lane.get(String(f.id))));
  const portals = (edges.portals ?? []).filter((p) => present.has(p.source) && present.has(p.target));
  const portalLane = lanes(portals.map((p) => ({ id: p.id, source: p.source, target: p.target })));
  for (const p of portals) result.push(portalEdge(p, styles[String(p.flow.id)], portalLane.get(p.id)));
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// Layout snapshot & diff
// ---------------------------------------------------------------------------------------------------------------------

export function snapshotFromNodes(nodes: CanvasNode[], grid: number): Snapshot {
  const snapshot: Snapshot = { nodes: {}, groups: {}, notes: {} };
  for (const n of nodes) {
    if (!isNoteNode(n)) continue;
    const size = nodeSize(n);
    snapshot.notes[n.data.clientKey] = {
      clientKey: n.data.clientKey,
      dbId: n.data.dbId,
      text: n.data.text,
      color: n.data.color,
      x: snap(n.position.x, grid),
      y: snap(n.position.y, grid),
      width: snap(size.width, grid),
      height: snap(size.height, grid),
    };
  }
  const groupKeyById = new Map<string, string>();
  for (const n of nodes) {
    if (!isGroupNode(n)) continue;
    const size = nodeSize(n);
    groupKeyById.set(n.id, n.data.clientKey);
    snapshot.groups[n.data.clientKey] = {
      clientKey: n.data.clientKey,
      dbId: n.data.dbId,
      name: n.data.name,
      color: n.data.color,
      x: snap(n.position.x, grid),
      y: snap(n.position.y, grid),
      width: snap(size.width, grid),
      height: snap(size.height, grid),
      collapsed: !!n.data.collapsed,
    };
  }
  for (const n of nodes) {
    if (!isObjectNode(n)) continue;
    snapshot.nodes[n.data.key] = {
      key: n.data.key,
      dbId: n.data.dbId,
      x: snap(n.position.x, grid),
      y: snap(n.position.y, grid),
      // Only an explicit size (set by resizing) is stored, the measured one is not
      width: n.width ? snap(n.width, grid) : null,
      height: n.height ? snap(n.height, grid) : null,
      groupKey: n.parentId ? (groupKeyById.get(n.parentId) ?? null) : null,
      color: n.data.color || '',
    };
  }
  return snapshot;
}

function sameGroup(a: SnapGroup, b: SnapGroup): boolean {
  return a.name === b.name && a.color === b.color && a.x === b.x && a.y === b.y && a.width === b.width
    && a.height === b.height && !!a.collapsed === !!b.collapsed;
}

function sameNote(a: SnapNote, b: SnapNote): boolean {
  return a.text === b.text && a.color === b.color && a.x === b.x && a.y === b.y && a.width === b.width
    && a.height === b.height;
}

function sameNode(a: SnapNode, b: SnapNode): boolean {
  return a.x === b.x && a.y === b.y && a.groupKey === b.groupKey && a.width === b.width && a.height === b.height
    && (a.color || '') === (b.color || '');
}

/**
 * Compute the minimal layout payload that turns `saved` into `current`. Returns null when nothing changed.
 */
export function diffLayout(saved: Snapshot, current: Snapshot): LayoutPayload | null {
  const payload: LayoutPayload = {
    groups: [], nodes: [], notes: [], deleted_nodes: [], deleted_groups: [], deleted_notes: [],
  };

  for (const n of Object.values(current.notes ?? {})) {
    const before = saved.notes?.[n.clientKey];
    if (before && before.dbId !== null && sameNote(before, n)) continue;
    const item: Record<string, unknown> = {
      text: n.text, color: n.color, x: n.x, y: n.y, width: n.width, height: n.height,
    };
    if (n.dbId !== null) item.id = n.dbId;
    else item.key = n.clientKey;
    payload.notes.push(item);
  }
  for (const n of Object.values(saved.notes ?? {})) {
    if (!current.notes?.[n.clientKey] && n.dbId !== null) payload.deleted_notes.push(n.dbId);
  }

  for (const g of Object.values(current.groups)) {
    const before = saved.groups[g.clientKey];
    if (before && before.dbId !== null && sameGroup(before, g)) continue;
    const item: Record<string, unknown> = {
      name: g.name, color: g.color, x: g.x, y: g.y, width: g.width, height: g.height, collapsed: !!g.collapsed,
    };
    if (g.dbId !== null) item.id = g.dbId;
    else item.key = g.clientKey;
    payload.groups.push(item);
  }
  for (const g of Object.values(saved.groups)) {
    if (!current.groups[g.clientKey] && g.dbId !== null) payload.deleted_groups.push(g.dbId);
  }

  for (const n of Object.values(current.nodes)) {
    const before = saved.nodes[n.key];
    // A node whose group was just deleted must be re-sent even if the numbers look equal
    const groupGone = before?.groupKey && !current.groups[before.groupKey];
    if (before && before.dbId !== null && n.dbId !== null && sameNode(before, n) && !groupGone) continue;
    const item: Record<string, unknown> = { x: n.x, y: n.y };
    if (before ? n.width !== before.width || n.height !== before.height : n.width !== null) {
      item.width = n.width;
      item.height = n.height;
    }
    if ((n.color || '') !== (before?.color || '')) item.color = n.color || '';
    if (n.dbId !== null) {
      item.id = n.dbId;
    } else {
      const parsed = parseKey(n.key);
      if (!parsed) continue;
      item.object_type = parsed.label;
      item.object_id = parsed.id;
    }
    if (n.groupKey) {
      const group = current.groups[n.groupKey];
      if (group?.dbId != null) item.group = group.dbId;
      else item.group_key = n.groupKey;
    } else {
      item.group = null;
    }
    payload.nodes.push(item);
  }
  for (const n of Object.values(saved.nodes)) {
    if (!current.nodes[n.key] && n.dbId !== null) payload.deleted_nodes.push(n.dbId);
  }

  const empty = !payload.groups.length && !payload.nodes.length && !payload.deleted_nodes.length
    && !payload.deleted_groups.length && !payload.notes.length && !payload.deleted_notes.length;
  return empty ? null : payload;
}

/** After a successful save: assign the database IDs returned by the backend to the sent snapshot. */
export function applySaveResult(
  sent: Snapshot,
  createdGroups: Record<string, number>,
  createdNodes: Record<string, number>,
  createdNotes: Record<string, number> = {},
): Snapshot {
  const notes: Record<string, SnapNote> = {};
  for (const [k, n] of Object.entries(sent.notes ?? {})) {
    notes[k] = { ...n, dbId: n.dbId ?? createdNotes[k] ?? null };
  }
  const groups: Record<string, SnapGroup> = {};
  for (const [k, g] of Object.entries(sent.groups)) {
    groups[k] = { ...g, dbId: g.dbId ?? createdGroups[k] ?? null };
  }
  const nodes: Record<string, SnapNode> = {};
  for (const [k, n] of Object.entries(sent.nodes)) {
    nodes[k] = { ...n, dbId: n.dbId ?? createdNodes[k] ?? null };
  }
  return { groups, nodes, notes };
}

// ---------------------------------------------------------------------------------------------------------------------
// Placement of new nodes
// ---------------------------------------------------------------------------------------------------------------------

const WORKLOADS_PER_ROW = 6;

/**
 * Positions for nodes that are added without an explicit drop position ("Add missing"): services go below
 * their parent if it is on the canvas, everything else into a row below the existing content.
 */
export function placeNew(
  existing: CanvasNode[],
  newKeys: string[],
  descriptors: Record<string, ObjectDescriptor>,
  grid: number,
): Record<string, { x: number; y: number }> {
  const byId = new Map(existing.map((n) => [n.id, n]));
  let maxY = 0;
  let minX = Infinity;
  for (const n of existing) {
    if (n.parentId) continue;
    const size = nodeSize(n);
    maxY = Math.max(maxY, n.position.y + size.height);
    minX = Math.min(minX, n.position.x);
  }
  if (!Number.isFinite(minX)) minX = 0;
  const gap = 40;
  const result: Record<string, { x: number; y: number }> = {};
  const childCount = new Map<string, number>();
  let rowX = minX;
  const rowY = existing.length ? maxY + gap * 2 : 0;

  // Namespaces and other workloads come in dozens: rows of their own instead of one endless row
  const workloads = newKeys.filter((k) => descriptors[k]?.type === 'workload');
  const firstRow = rowY + (workloads.length < newKeys.length ? NODE_HEIGHT + gap : 0);
  workloads.forEach((key, i) => {
    result[key] = {
      x: snap(minX + (i % WORKLOADS_PER_ROW) * (NODE_WIDTH + gap), grid),
      y: snap(firstRow + Math.floor(i / WORKLOADS_PER_ROW) * (NODE_HEIGHT + gap), grid),
    };
  });

  // Hosts first, so services added in the same batch can be placed below them
  const sorted = [...newKeys].sort((a, b) => Number(LABEL_TO_TYPE[parseKey(a)?.label ?? ''] === 'service')
    - Number(LABEL_TO_TYPE[parseKey(b)?.label ?? ''] === 'service'));
  for (const key of sorted) {
    if (result[key]) continue;
    const parentKey = descriptors[key]?.service?.parent_key;
    const parentNode = parentKey ? byId.get(parentKey) : undefined;
    const parentPos = parentNode ? absolutePosition(parentNode, byId) : parentKey ? result[parentKey] : undefined;
    if (parentKey && parentPos) {
      const i = childCount.get(parentKey) ?? 0;
      childCount.set(parentKey, i + 1);
      result[key] = {
        x: snap(parentPos.x + (i % 3) * (NODE_WIDTH + gap / 2) - (NODE_WIDTH + gap / 2), grid),
        y: snap(parentPos.y + (NODE_HEIGHT + gap) * (1 + Math.floor(i / 3)) + gap, grid),
      };
    } else {
      result[key] = { x: snap(rowX, grid), y: snap(rowY, grid) };
      rowX += NODE_WIDTH + gap;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// Impact analysis
// ---------------------------------------------------------------------------------------------------------------------

export interface Impact {
  /** First failed object (kept for single-failure callers). */
  root: string;
  /** All objects failed on purpose (multi-failure scenario). */
  roots: Set<string>;
  /** Objects that fail together with the root: services on a failed host, applications of failed services. */
  direct: Set<string>;
  /** Objects that depend on a failed object through a connection (source -> failed target), transitively. */
  indirect: Set<string>;
  /** Objects that keep running but can no longer be reached: targets behind a failed proxy, and their applications. */
  unreachable: Set<string>;
  /** Connections that break: failed target (or either end if bidirectional), failed proxy or failed hop. */
  flows: Set<number>;
  /**
   * Objects that keep running with less redundancy: a cluster that lost some (not all) of its hosts, its VMs that are
   * not pinned to a host (HA restarts them on the remaining hosts), and what runs on them. Kubernetes: a cluster that
   * lost a node, its workloads once a worker or the majority of the control plane is lost. Not counted as affected.
   */
  degraded: Set<string>;
}

/** How many control plane nodes a cluster can lose before etcd has no majority left (3 -> 1, 5 -> 2, 1 -> 0). */
export function controlPlaneTolerance(nodes: number): number {
  return Math.max(0, Math.ceil(nodes / 2) - 1);
}

/**
 * "What breaks if <root> fails?" – evaluated on the edges known to the canvas.
 *   1. Structural failure: device -> VMs pinned to it -> services running on them -> applications made of those
 *      services (everything connected by "runs on" / "part of" edges).
 *   2. Dependents: whoever uses a failed object loses that dependency (and so on, transitively). A connection also
 *      breaks when an object it passes through (a hop) fails.
 *   3. Proxies: for a connection of kind "proxy" the target is reached through the source. If the source (or a hop)
 *      fails, the target and the applications it belongs to become unreachable. Targets behind an unreachable proxy
 *      are unreachable as well.
 *   4. Cables: a device whose cables (on the canvas) all lead to failed or unreachable devices is unreachable, and so
 *      is everything running on it. Example: a switch fails, the servers only cabled to it become unreachable.
 *   5. Networks: a prefix fails together with its VLAN. A device/VM whose networks (on the canvas) have all failed is
 *      unreachable. A failing member never affects the network; connections passing through a failed network (hop)
 *      break as in 2. Overlay networks (VPN such as Tailscale) run over the member's other networks and are no
 *      redundant path: only members in nothing but overlays depend on them.
 *   6. DNS records: unreachable once all IP addresses they resolve to (on the canvas) have failed or are unreachable.
 *   7. Clusters: all VMs of a failed cluster fail. The cluster's hosts on the canvas are a redundancy group for its VMs
 *      that are not pinned to a host: they fail with the cluster once all hosts have failed, are unreachable once all
 *      hosts are failed or unreachable, and are only degraded (with the cluster and what runs on them) while some
 *      hosts are left. VMs pinned to a host fail with that host (1.). Applications that run in the cluster count like
 *      VMs without a host.
 *   8. Kubernetes clusters work like 7. with the worker nodes as hosts and the workloads (namespaces, applications) as
 *      VMs: pods are rescheduled to the remaining workers. The control plane is judged on its own: workloads keep
 *      running without it, so losing one of its nodes degrades the cluster, and losing the majority (etcd quorum)
 *      degrades its workloads too, because nothing is rescheduled any more. Everything in a cluster that is
 *      unreachable (e.g. the virtualization below it) is unreachable.
 */
export function computeImpact(rootOrRoots: string | string[], edges: GraphEdges): Impact {
  const rootList = Array.isArray(rootOrRoots) ? rootOrRoots : [rootOrRoots];
  const roots = new Set(rootList);
  const root = rootList[0] ?? '';
  // Links to other canvases: their connections count too, with the far object standing behind the link node.
  // Analysing a link node means "everything on that canvas that connects here fails".
  const linkFars = new Map<string, Set<string>>();
  for (const p of edges.portals ?? []) {
    const link = p.target !== p.flow.target ? p.target : p.source;
    if (!linkFars.has(link)) linkFars.set(link, new Set());
    linkFars.get(link)!.add(p.far_key);
  }
  const flowIds = new Set(edges.flows.map((f) => f.id));
  const allFlows = [...edges.flows];
  for (const p of edges.portals ?? []) {
    if (!flowIds.has(p.flow.id)) {
      flowIds.add(p.flow.id);
      allFlows.push(p.flow);
    }
  }
  const groupKey = (f: Flow) => (f.redundancy_group
    ? `${f.kind === 'proxy' ? `p|${f.target}` : `u|${f.source}`}|${f.redundancy_group}`
    : null);
  const groups = new Map<string, Flow[]>();
  for (const f of allFlows) {
    const key = groupKey(f);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(f);
  }

  const clusters = edges.clusters ?? [];
  const direct = new Set<string>();
  for (const r of roots) {
    direct.add(r);
    for (const far of linkFars.get(r) ?? []) direct.add(far);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of edges.runs_on) {
      if (direct.has(r.target) && !direct.has(r.source)) {
        direct.add(r.source);
        changed = true;
      }
    }
    for (const p of edges.part_of ?? []) {
      if (direct.has(p.source) && !direct.has(p.target)) {
        direct.add(p.target);
        changed = true;
      }
    }
    // A prefix fails with its VLAN (a device/VM in a failed network is only unreachable, see below)
    for (const m of edges.member_of ?? []) {
      if (direct.has(m.target) && isNetworkKey(m.source) && !direct.has(m.source)) {
        direct.add(m.source);
        changed = true;
      }
    }
    for (const c of clusters) {
      // All hosts down: the cluster (if drawn) and its VMs without a host fail
      const allHostsDown = c.hosts.length > 0 && c.hosts.every((h) => direct.has(h));
      if (allHostsDown && c.present && !direct.has(c.key)) {
        direct.add(c.key);
        changed = true;
      }
      const vms = direct.has(c.key) ? c.vms : allHostsDown ? c.floating : [];
      for (const vm of vms) {
        if (!direct.has(vm)) {
          direct.add(vm);
          changed = true;
        }
      }
    }
  }

  const failed = new Set(direct);
  const cablePeers = new Map<string, Set<string>>();
  for (const c of edges.cables ?? []) {
    if (!cablePeers.has(c.source)) cablePeers.set(c.source, new Set());
    if (!cablePeers.has(c.target)) cablePeers.set(c.target, new Set());
    cablePeers.get(c.source)!.add(c.target);
    cablePeers.get(c.target)!.add(c.source);
  }
  const networksOf = new Map<string, Set<string>>();
  // Overlay networks (VPN such as Tailscale) of each member: they run over its other networks
  const overlaysOf = new Map<string, Set<string>>();
  for (const m of edges.member_of ?? []) {
    if (isNetworkKey(m.source)) continue;
    const target = m.overlay ? overlaysOf : networksOf;
    if (!target.has(m.source)) target.set(m.source, new Set());
    target.get(m.source)!.add(m.target);
  }
  // Members only in overlays: the overlays are their only networks on the canvas
  for (const [member, overlays] of overlaysOf) {
    if (!networksOf.has(member)) networksOf.set(member, overlays);
  }
  const indirect = new Set<string>();
  const unreachable = new Set<string>();
  const flows = new Set<number>();
  const markUnreachable = (key: string) => {
    if (failed.has(key) || unreachable.has(key)) return false;
    unreachable.add(key);
    return true;
  };
  const hopFailed = (f: Flow) => (f.hop_keys ?? []).some((k) => failed.has(k));
  // A proxy is down when its source is failed or unreachable; a "uses" connection when its target failed
  const proxyDown = (f: Flow) => f.status === 'disabled' || failed.has(f.source) || unreachable.has(f.source) || hopFailed(f);
  const usesDown = (f: Flow) => f.status === 'disabled' || failed.has(f.target) || hopFailed(f);
  changed = true;
  while (changed) {
    changed = false;
    for (const f of allFlows) {
      if (f.status === 'disabled') continue;
      const group = groupKey(f);
      if (f.kind === 'proxy') {
        if (!proxyDown(f)) continue;
        flows.add(f.id);
        // Behind redundant proxies the target stays reachable while one of them works
        if (group && !groups.get(group)!.every(proxyDown)) continue;
        if (markUnreachable(f.target)) changed = true;
        continue;
      }
      const dependents: string[] = [];
      if (usesDown(f)) {
        flows.add(f.id);
        if (!group || groups.get(group)!.every(usesDown)) dependents.push(f.source);
      }
      if (f.direction === 'bi' && (failed.has(f.source) || hopFailed(f))) {
        flows.add(f.id);
        dependents.push(f.target);
      }
      for (const dependent of dependents) {
        if (!failed.has(dependent)) {
          failed.add(dependent);
          indirect.add(dependent);
          unreachable.delete(dependent);
          changed = true;
        }
      }
    }
    for (const p of edges.part_of ?? []) {
      if (unreachable.has(p.source) && markUnreachable(p.target)) changed = true;
    }
    for (const [device, peers] of cablePeers) {
      if (direct.has(device)) continue;
      if ([...peers].every((p) => direct.has(p) || unreachable.has(p)) && markUnreachable(device)) changed = true;
    }
    for (const [member, networks] of networksOf) {
      if (direct.has(member)) continue;
      // DNS records: unreachable once every IP they resolve to has failed or is unreachable (GSLB: one per site)
      const down = isDnsRecordKey(member)
        ? (n: string) => failed.has(n) || unreachable.has(n)
        : (n: string) => direct.has(n);
      if ([...networks].every(down) && markUnreachable(member)) changed = true;
    }
    for (const r of edges.runs_on) {
      if (unreachable.has(r.target) && markUnreachable(r.source)) changed = true;
    }
    for (const c of clusters) {
      if (c.kubernetes && unreachable.has(c.key)) {
        for (const k of c.vms) if (markUnreachable(k)) changed = true;
      }
      if (!c.hosts.length || direct.has(c.key)) continue;
      const out = (h: string) => failed.has(h) || unreachable.has(h);
      if (!c.hosts.every(out)) continue;
      const members = c.present ? [c.key, ...c.floating] : c.floating;
      if (c.hosts.every((h) => failed.has(h))) {
        // All hosts failed, some only through a dependency: their VMs go down with them
        for (const k of members) {
          if (!failed.has(k)) {
            failed.add(k);
            indirect.add(k);
            unreachable.delete(k);
            changed = true;
          }
        }
      } else {
        for (const k of members) if (markUnreachable(k)) changed = true;
      }
    }
  }
  // Clusters that lost some of their hosts keep running with less redundancy
  const degraded = new Set<string>();
  const affected = (k: string) => failed.has(k) || unreachable.has(k) || roots.has(k);
  const lost = (h: string) => failed.has(h) || unreachable.has(h);
  for (const c of clusters) {
    const control = c.control_plane ?? [];
    const controlLost = control.filter(lost).length;
    if (controlLost && c.present && !affected(c.key)) degraded.add(c.key);
    const quorumLost = controlLost > controlPlaneTolerance(control.length);
    if (!quorumLost && !c.hosts.some(lost)) continue;
    const members = quorumLost ? c.vms : c.floating;
    for (const k of c.present ? [c.key, ...members] : members) if (!affected(k)) degraded.add(k);
  }
  const degradedBelow = (key: string) => edges.runs_on.some((r) => r.source === key && degraded.has(r.target));
  changed = degraded.size > 0;
  while (changed) {
    changed = false;
    for (const r of edges.runs_on) {
      if (degraded.has(r.target) && !degraded.has(r.source) && !affected(r.source)) {
        degraded.add(r.source);
        changed = true;
      }
    }
    // A Kubernetes cluster degraded by what it runs on (the virtualization cluster below) degrades its workloads
    for (const c of clusters) {
      if (!c.kubernetes || !degradedBelow(c.key)) continue;
      for (const k of c.vms) {
        if (!degraded.has(k) && !affected(k)) {
          degraded.add(k);
          changed = true;
        }
      }
    }
    for (const p of edges.part_of ?? []) {
      if (degraded.has(p.source) && !degraded.has(p.target) && !affected(p.target)) {
        degraded.add(p.target);
        changed = true;
      }
    }
  }
  // Link nodes show what happens behind them: affected if a far object fails or depends on a failure
  for (const [link, fars] of linkFars) {
    if (roots.has(link)) continue;
    if ([...fars].some((k) => failed.has(k))) indirect.add(link);
    else if ([...fars].some((k) => unreachable.has(k))) unreachable.add(link);
  }
  for (const r of roots) {
    for (const far of linkFars.get(r) ?? []) {
      if (!roots.has(far)) direct.delete(far);
    }
  }
  for (const r of roots) {
    direct.delete(r);
    indirect.delete(r);
    unreachable.delete(r);
    degraded.delete(r);
  }
  return { root, roots, direct, indirect, unreachable, flows, degraded };
}

export function impactRole(impact: Impact | null, key: string): ImpactRole | undefined {
  if (!impact) return undefined;
  if (impact.roots.has(key)) return 'root';
  if (impact.direct.has(key)) return 'direct';
  if (impact.indirect.has(key)) return 'indirect';
  if (impact.unreachable.has(key)) return 'unreachable';
  if (impact.degraded?.has(key)) return 'degraded';
  return 'none';
}

/** Number of objects affected by an impact (roots not counted). */
export function impactSize(impact: Impact): number {
  return impact.direct.size + impact.indirect.size + impact.unreachable.size;
}

export interface SpofEntry {
  key: string;
  direct: number;
  indirect: number;
  unreachable: number;
  total: number;
  /** Sum of the weights of the affected objects (applications weighted by their criticality); ranks the list. */
  score: number;
  /** Affected applications of high criticality. */
  critical: number;
}

/** Weight of an affected application by its criticality; everything else counts 1. */
export const CRITICALITY_WEIGHTS: Record<string, number> = { high: 5, medium: 2, low: 1 };

/**
 * Single points of failure: fail every candidate on its own and rank by how many objects are affected.
 * Weighting: direct and indirect failures count fully, unreachable objects too (they are out of service).
 * Applications count by their criticality (`criticalityOf`), so a failure taking down a critical application ranks
 * above one that only affects unimportant ones.
 */
export function rankSpof(
  candidates: string[],
  edges: GraphEdges,
  limit = 10,
  criticalityOf: (key: string) => string | undefined = () => undefined,
): SpofEntry[] {
  const out: SpofEntry[] = [];
  for (const key of candidates) {
    const imp = computeImpact(key, edges);
    const total = impactSize(imp);
    if (total === 0) continue;
    let score = 0;
    let critical = 0;
    for (const set of [imp.direct, imp.indirect, imp.unreachable]) {
      for (const k of set) {
        const crit = criticalityOf(k);
        score += CRITICALITY_WEIGHTS[crit ?? ''] ?? 1;
        if (crit === 'high') critical += 1;
      }
    }
    out.push({
      key, direct: imp.direct.size, indirect: imp.indirect.size, unreachable: imp.unreachable.size, total, score, critical,
    });
  }
  out.sort((a, b) => b.score - a.score || b.total - a.total || b.direct - a.direct || a.key.localeCompare(b.key));
  return out.slice(0, limit);
}
