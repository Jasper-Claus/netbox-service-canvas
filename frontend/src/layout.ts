import type { ElkExtendedEdge, ElkNode, ElkPort } from 'elkjs/lib/elk-api';
import { anchorPoint, LANE_GAP, type Side } from './ends';
import {
  type CanvasEdge, type CanvasNode, DERIVED_STYLE_KEY, isGroupNode, isNoteNode, isObjectNode, nodeSize, snap, styleKeyOf,
} from './graph';
import type { EdgeStyle, EdgeStyles, Point } from './types';

export type LayoutDirection = 'RIGHT' | 'DOWN';

export interface LayoutOptions {
  /** RIGHT: columns from left to right (default); DOWN: rows from top to bottom. */
  direction?: LayoutDirection;
  /**
   * Lay out only these nodes (object nodes; a selected group stands for its members). Everything else keeps its
   * position; the selection is placed where it was, or the nearest free spot below it.
   */
  only?: ReadonlySet<string>;
}

/** Orthogonal route of a connection line: bend points (canvas coordinates) and the sides it leaves and enters. */
export interface EdgeRoute {
  points: Point[];
  from: Side;
  to: Side;
}

export interface LayoutResult {
  nodes: CanvasNode[];
  /** Orthogonal routes of the lines between laid-out objects (connections and derived edges), keyed by edge id. */
  routes: Record<string, EdgeRoute>;
  /** Nodes whose position changed. */
  moved: Set<string>;
}

const GROUP_PADDING = { top: 50, left: 30, bottom: 30, right: 30 };
const GROUP_PADDING_OPTION = `[top=${GROUP_PADDING.top},left=${GROUP_PADDING.left},bottom=${GROUP_PADDING.bottom},right=${GROUP_PADDING.right}]`;
const GAP = 40;

/** Icons of device roles that mark a device as part of the network (router, switch, firewall, wireless controller). */
export const NETWORK_ICONS: ReadonlySet<string> = new Set([
  'mdi-router', 'mdi-router-network', 'mdi-switch', 'mdi-wall-fire', 'mdi-access-point-network', 'mdi-lan',
]);

/**
 * Column (layer) of a node, from the physical layer to the applications:
 * 0 circuits · 1 network devices · 2 prefixes and VLANs · 3 other devices and endpoints · 4 VMs ·
 * 5 services, IP addresses, DNS records · 6 applications · 7 links to other canvases.
 * A device counts as network device by its role icon or when it is cabled to two or more devices on the canvas.
 */
export function layerOf(node: CanvasNode, cablePeers: ReadonlyMap<string, ReadonlySet<string>> = new Map()): number {
  if (!isObjectNode(node) || !node.data.desc) return 3;
  const desc = node.data.desc;
  switch (desc.type) {
    case 'circuit': return 0;
    case 'device':
      return (desc.icon && NETWORK_ICONS.has(desc.icon)) || (cablePeers.get(node.id)?.size ?? 0) >= 2 ? 1 : 3;
    case 'prefix':
    case 'vlan': return 2;
    case 'endpoint': return 3;
    case 'virtualmachine': return 4;
    case 'service':
    case 'ipaddress':
    case 'dnsrecord': return 5;
    case 'application': return 6;
    case 'canvas': return 7;
    default: return 3;
  }
}

function cablePeersOf(edges: CanvasEdge[]): Map<string, Set<string>> {
  const peers = new Map<string, Set<string>>();
  for (const e of edges) {
    if (e.data?.kind !== 'cable') continue;
    if (!peers.has(e.source)) peers.set(e.source, new Set());
    if (!peers.has(e.target)) peers.set(e.target, new Set());
    peers.get(e.source)!.add(e.target);
    peers.get(e.target)!.add(e.source);
  }
  return peers;
}

interface Box { x: number; y: number; width: number; height: number }

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function absolutePosition(node: CanvasNode, byId: ReadonlyMap<string, CanvasNode>): Point {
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

function boxOf(node: CanvasNode, byId: ReadonlyMap<string, CanvasNode>): Box {
  return { ...absolutePosition(node, byId), ...nodeSize(node) };
}

/** Sides of the two ports of every box: where lines leave (out) and enter (in). */
function portSides(direction: LayoutDirection): { out: Side; in: Side; elkOut: string; elkIn: string } {
  return direction === 'RIGHT'
    ? { out: 'right', in: 'left', elkOut: 'EAST', elkIn: 'WEST' }
    : { out: 'bottom', in: 'top', elkOut: 'SOUTH', elkIn: 'NORTH' };
}

function leafNode(n: CanvasNode, layer: number, direction: LayoutDirection): ElkNode {
  const { width, height } = nodeSize(n);
  const sides = portSides(direction);
  const outPos = direction === 'RIGHT' ? { x: width, y: height / 2 } : { x: width / 2, y: height };
  const inPos = direction === 'RIGHT' ? { x: 0, y: height / 2 } : { x: width / 2, y: 0 };
  const ports: ElkPort[] = [
    { id: `${n.id}#in`, ...inPos, width: 0, height: 0, layoutOptions: { 'elk.port.side': sides.elkIn } },
    { id: `${n.id}#out`, ...outPos, width: 0, height: 0, layoutOptions: { 'elk.port.side': sides.elkOut } },
  ];
  return {
    id: n.id,
    width,
    height,
    ports,
    layoutOptions: { 'elk.partitioning.partition': String(layer), 'elk.portConstraints': 'FIXED_POS' },
  };
}

function rootOptions(direction: LayoutDirection, hierarchical: boolean): Record<string, string> {
  return {
    'elk.algorithm': 'layered',
    'elk.direction': direction,
    ...(hierarchical ? { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' } : {}),
    'elk.partitioning.activate': 'true',
    'elk.edgeRouting': 'ORTHOGONAL',
    'elk.json.edgeCoords': 'ROOT',
    'elk.randomSeed': '1',
    'elk.layered.spacing.nodeNodeBetweenLayers': '100',
    'elk.layered.spacing.edgeNodeBetweenLayers': '20',
    'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
    'elk.spacing.nodeNode': String(GAP),
    'elk.spacing.edgeNode': '20',
    'elk.spacing.edgeEdge': '12',
    'elk.spacing.componentComponent': '80',
    'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
    'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
    'elk.layered.crossingMinimization.thoroughness': '15',
    'elk.layered.layering.strategy': 'NETWORK_SIMPLEX',
  };
}

interface Oriented {
  edge: CanvasEdge;
  first: string;
  second: string;
  flipped: boolean;
}

/** Edges run from the lower layer to the higher one (a service points to its host: reversed). */
function orient(edges: CanvasEdge[], layers: ReadonlyMap<string, number>): Oriented[] {
  return edges.map((edge) => {
    const ls = layers.get(edge.source)!;
    const lt = layers.get(edge.target)!;
    const flipped = ls > lt || (ls === lt && edge.data?.kind === 'runs_on');
    return { edge, first: flipped ? edge.target : edge.source, second: flipped ? edge.source : edge.target, flipped };
  });
}

function elkEdge(o: Oriented): ElkExtendedEdge {
  return { id: o.edge.id, sources: [`${o.first}#out`], targets: [`${o.second}#in`] };
}

type Sections = Map<string, Point[]>;

function collectSections(graph: ElkNode, out: Sections = new Map()): Sections {
  for (const e of (graph.edges ?? []) as ElkExtendedEdge[]) {
    const s = e.sections?.[0];
    if (s) out.set(e.id, [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]);
  }
  for (const c of graph.children ?? []) collectSections(c, out);
  return out;
}

/**
 * Route of a flow edge from the ELK polyline: start and end move to the drawn anchor points of the final (snapped)
 * boxes, the first and last bend follow them, parallel lines (lanes) get their own vertical channel.
 */
function routeFor(
  polyline: Point[], o: Oriented, sourceBox: Box, targetBox: Box, direction: LayoutDirection,
): EdgeRoute {
  const sides = portSides(direction);
  const line = o.flipped ? [...polyline].reverse() : polyline;
  const from = o.flipped ? sides.in : sides.out;
  const to = o.flipped ? sides.out : sides.in;
  const lane = o.edge.data && 'lane' in o.edge.data ? o.edge.data.lane ?? 0 : 0;
  const shift = lane * LANE_GAP;
  const start = anchorPoint(sourceBox, from, shift);
  const end = anchorPoint(targetBox, to, shift);
  const across = direction === 'RIGHT' ? 'y' : 'x';
  const along = direction === 'RIGHT' ? 'x' : 'y';
  const round = (v: number) => Math.round(v * 10) / 10;
  let bends = line.slice(1, -1).map((p) => ({ x: round(p.x), y: round(p.y) }));
  if (shift) bends = bends.map((p) => ({ ...p, [along]: round(p[along] + shift) }));
  if (!bends.length) {
    if (Math.abs(start[across] - end[across]) > 0.5) {
      const mid = round((start[along] + end[along]) / 2);
      bends = [
        { [along]: mid, [across]: start[across] } as unknown as Point,
        { [along]: mid, [across]: end[across] } as unknown as Point,
      ];
    }
  } else {
    bends[0] = { ...bends[0], [across]: start[across] };
    bends[bends.length - 1] = { ...bends[bends.length - 1], [across]: end[across] };
  }
  return { points: bends, from, to };
}

/** Snapped position: on the grid along the flow, centred on the grid across it (so aligned boxes share their ports). */
function snapBox(p: Point, size: { width: number; height: number }, grid: number, direction: LayoutDirection): Point {
  if (direction === 'RIGHT') return { x: snap(p.x, grid), y: snap(p.y + size.height / 2, grid) - size.height / 2 };
  return { x: snap(p.x + size.width / 2, grid) - size.width / 2, y: snap(p.y, grid) };
}

const ceilTo = (v: number, grid: number) => (grid ? Math.ceil(v / grid) * grid : Math.ceil(v));

/**
 * Automatic layout with ELK (layered, orthogonal routing). Columns follow the network layers (see layerOf), groups are
 * compound nodes so their members stay inside, notes keep their place unless a box would cover them. Returns the new
 * nodes and an orthogonal route for every connection line between laid-out objects. elkjs is loaded lazily (separate
 * chunk) because it is large and only needed on demand.
 */
export async function autoLayout(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  grid: number,
  options: LayoutOptions = {},
): Promise<LayoutResult> {
  const direction = options.direction ?? 'RIGHT';
  if (!nodes.length) return { nodes: [], routes: {}, moved: new Set() };
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  const peers = cablePeersOf(edges);
  const layers = new Map<string, number>();
  for (const n of nodes) if (isObjectNode(n)) layers.set(n.id, layerOf(n, peers));

  const result = options.only
    ? await layoutSelection(elk, nodes, edges, grid, direction, layers, options.only)
    : await layoutAll(elk, nodes, edges, grid, direction, layers);

  const before = new Map(nodes.map((n) => [n.id, n.position]));
  const moved = new Set<string>();
  for (const n of result.nodes) {
    const p = before.get(n.id);
    if (!p || p.x !== n.position.x || p.y !== n.position.y) moved.add(n.id);
  }
  return { ...result, moved };
}

type Elk = { layout: (graph: ElkNode) => Promise<ElkNode> };

async function layoutAll(
  elk: Elk, nodes: CanvasNode[], edges: CanvasEdge[], grid: number, direction: LayoutDirection,
  layers: Map<string, number>,
): Promise<Omit<LayoutResult, 'moved'>> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const elkNodes = new Map<string, ElkNode>();
  const groupLayer = (g: CanvasNode): number => {
    const members = nodes.filter((n) => n.parentId === g.id && !isNoteNode(n));
    const values = members.map((m) => (isGroupNode(m) ? groupLayer(m) : layers.get(m.id) ?? 3));
    return values.length ? Math.min(...values) : 3;
  };
  for (const n of nodes) {
    if (isNoteNode(n)) continue;
    if (isGroupNode(n)) {
      const hasMembers = nodes.some((m) => m.parentId === n.id && !isNoteNode(m));
      const layer = groupLayer(n);
      layers.set(n.id, layer);
      elkNodes.set(n.id, hasMembers
        ? {
          id: n.id,
          children: [],
          layoutOptions: {
            'elk.padding': GROUP_PADDING_OPTION,
            'elk.partitioning.partition': String(layer),
            'elk.partitioning.activate': 'true',
          },
        }
        : { id: n.id, ...nodeSize(n), layoutOptions: { 'elk.partitioning.partition': String(layer) } });
    } else {
      elkNodes.set(n.id, leafNode(n, layers.get(n.id) ?? 3, direction));
    }
  }
  const top: ElkNode[] = [];
  for (const n of nodes) {
    const elkNode = elkNodes.get(n.id);
    if (!elkNode) continue;
    const parent = n.parentId ? elkNodes.get(n.parentId) : undefined;
    if (parent?.children) parent.children.push(elkNode);
    else top.push(elkNode);
  }

  const leaves = new Set(nodes.filter((n) => isObjectNode(n)).map((n) => n.id));
  const oriented = orient(edges.filter((e) => leaves.has(e.source) && leaves.has(e.target) && e.source !== e.target), layers);
  const laid = await elk.layout({
    id: 'root',
    layoutOptions: rootOptions(direction, true),
    children: top,
    edges: oriented.map(elkEdge),
  });

  // Absolute ELK positions, then snapped absolute positions (parents first, so members are placed inside them)
  const elkAbs = new Map<string, Box>();
  const walk = (list: ElkNode[] | undefined, ox: number, oy: number) => {
    for (const c of list ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      elkAbs.set(c.id, { x, y, width: c.width ?? 0, height: c.height ?? 0 });
      walk(c.children, x, y);
    }
  };
  walk(laid.children, 0, 0);

  const finalAbs = new Map<string, Box>();
  for (const [id, b] of elkAbs) {
    const n = byId.get(id)!;
    if (isGroupNode(n)) {
      finalAbs.set(id, { x: snap(b.x, grid), y: snap(b.y, grid), width: b.width, height: b.height });
    } else {
      finalAbs.set(id, { ...snapBox(b, nodeSize(n), grid, direction), ...nodeSize(n) });
    }
  }
  // Groups grow to hold their (snapped) members; deepest groups first
  const depth = (n: CanvasNode): number => (n.parentId ? 1 + depth(byId.get(n.parentId)!) : 0);
  const groups = nodes.filter((n) => isGroupNode(n) && elkAbs.has(n.id)).sort((a, b) => depth(b) - depth(a));
  for (const g of groups) {
    const box = finalAbs.get(g.id)!;
    const members = nodes.filter((m) => m.parentId === g.id && finalAbs.has(m.id)).map((m) => finalAbs.get(m.id)!);
    let right = box.x + box.width;
    let bottom = box.y + box.height;
    for (const m of members) {
      right = Math.max(right, m.x + m.width + GROUP_PADDING.right);
      bottom = Math.max(bottom, m.y + m.height + GROUP_PADDING.bottom);
    }
    finalAbs.set(g.id, { ...box, width: ceilTo(right - box.x, grid), height: ceilTo(bottom - box.y, grid) });
  }

  // Notes stay unless a box now covers them; those move below everything, side by side
  const occupied = [...finalAbs.values()];
  let bottomEdge = Math.max(...occupied.map((b) => b.y + b.height), 0);
  let left = Math.min(...occupied.map((b) => b.x), 0);
  const noteMoves = new Map<string, Point>();
  const keptNotes: Box[] = [];
  const kept = new Set<string>();
  const notes = nodes.filter(isNoteNode);
  for (const note of notes) {
    const box = boxOf(note, byId);
    if (occupied.some((b) => overlaps(b, box)) || keptNotes.some((b) => overlaps(b, box))) continue;
    keptNotes.push(box);
    kept.add(note.id);
  }
  bottomEdge = Math.max(bottomEdge, ...keptNotes.map((b) => b.y + b.height));
  left = Math.min(left, ...keptNotes.map((b) => b.x));
  let x = snap(left, grid);
  for (const note of notes) {
    if (kept.has(note.id)) continue;
    const box = boxOf(note, byId);
    const y = ceilTo(bottomEdge + GAP, grid);
    const parent = note.parentId ? finalAbs.get(note.parentId) ?? absolutePosition(byId.get(note.parentId)!, byId) : null;
    noteMoves.set(note.id, { x: x - (parent?.x ?? 0), y: y - (parent?.y ?? 0) });
    x += box.width + GAP;
  }

  const relative = (n: CanvasNode): Point => {
    const abs = finalAbs.get(n.id)!;
    const parent = n.parentId ? finalAbs.get(n.parentId) : undefined;
    return parent ? { x: abs.x - parent.x, y: abs.y - parent.y } : { x: abs.x, y: abs.y };
  };
  const out = nodes.map((n): CanvasNode => {
    if (isNoteNode(n)) {
      const p = noteMoves.get(n.id);
      return p ? { ...n, position: p } : n;
    }
    if (!finalAbs.has(n.id)) return n;
    const position = relative(n);
    if (isGroupNode(n)) {
      const { width, height } = finalAbs.get(n.id)!;
      return { ...n, position, width, height, style: { ...n.style, width, height } };
    }
    return { ...n, position };
  });

  const sections = collectSections(laid);
  const routes: Record<string, EdgeRoute> = {};
  for (const o of oriented) {
    const polyline = sections.get(o.edge.id);
    if (!polyline) continue;
    routes[o.edge.id] = routeFor(polyline, o, finalAbs.get(o.edge.source)!, finalAbs.get(o.edge.target)!, direction);
  }
  return { nodes: out, routes };
}

async function layoutSelection(
  elk: Elk, nodes: CanvasNode[], edges: CanvasEdge[], grid: number, direction: LayoutDirection,
  layers: Map<string, number>, only: ReadonlySet<string>,
): Promise<Omit<LayoutResult, 'moved'>> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // A selected group stands for its (object) members
  const selected = new Set<string>();
  for (const n of nodes) {
    if (!isObjectNode(n)) continue;
    if (only.has(n.id) || (n.parentId && only.has(n.parentId))) selected.add(n.id);
  }
  if (!selected.size) return { nodes, routes: {} };

  // One block per parent (top level or a group)
  const scopes = new Map<string, CanvasNode[]>();
  for (const n of nodes) {
    if (!selected.has(n.id)) continue;
    const scope = n.parentId ?? '';
    scopes.set(scope, [...(scopes.get(scope) ?? []), n]);
  }

  const obstacles: Box[] = nodes
    .filter((n) => !selected.has(n.id) && !isGroupNode(n))
    .map((n) => boxOf(n, byId));
  /** Groups a block in `scope` must stay out of: all except the scope itself and the groups around it. */
  const groupObstacles = (scope: string): Box[] => {
    const around = new Set<string>();
    for (let id: string | undefined = scope || undefined; id; id = byId.get(id)?.parentId) around.add(id);
    return nodes.filter((n) => isGroupNode(n) && !around.has(n.id)).map((n) => boxOf(n, byId));
  };
  const positions = new Map<string, Point>();
  const routes: Record<string, EdgeRoute> = {};
  const groupGrowth = new Map<string, Box>();

  for (const [scope, members] of scopes) {
    const ids = new Set(members.map((m) => m.id));
    const oriented = orient(edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target), layers);
    const laid = await elk.layout({
      id: 'root',
      layoutOptions: rootOptions(direction, false),
      children: members.map((m) => leafNode(m, layers.get(m.id) ?? 3, direction)),
      edges: oriented.map(elkEdge),
    });
    const parentAbs = scope ? absolutePosition(byId.get(scope)!, byId) : { x: 0, y: 0 };
    const origin = {
      x: Math.min(...members.map((m) => m.position.x)) + parentAbs.x,
      y: Math.min(...members.map((m) => m.position.y)) + parentAbs.y,
    };
    const local = new Map((laid.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0 }]));
    const blockAt = (dx: number, dy: number) => members.map((m) => {
      const p = local.get(m.id)!;
      return { id: m.id, box: { ...snapBox({ x: p.x + dx, y: p.y + dy }, nodeSize(m), grid, direction), ...nodeSize(m) } };
    });
    const blocked = [...obstacles, ...groupObstacles(scope)];
    const free = (block: { box: Box }[]) => block.every(({ box }) => !blocked.some((o) => overlaps(o, box)));
    // Where the selection was, else step away from it (down for columns, right for rows), else past everything
    let dx = origin.x;
    let dy = origin.y;
    const step = Math.max(grid, 20);
    let block = blockAt(dx, dy);
    for (let i = 1; i <= 300 && !free(block); i++) {
      if (direction === 'RIGHT') dy = origin.y + i * step; else dx = origin.x + i * step;
      block = blockAt(dx, dy);
    }
    if (!free(block)) {
      const all = blocked.length ? blocked : [{ x: 0, y: 0, width: 0, height: 0 }];
      dx = Math.max(...all.map((o) => o.x + o.width)) + GAP * 2;
      dy = origin.y;
      block = blockAt(dx, dy);
    }
    for (const { id, box } of block) {
      positions.set(id, { x: box.x - parentAbs.x, y: box.y - parentAbs.y });
      obstacles.push(box);
    }
    if (scope) {
      const g = byId.get(scope)!;
      const gb = boxOf(g, byId);
      let right = gb.x + gb.width;
      let bottom = gb.y + gb.height;
      for (const { box } of block) {
        right = Math.max(right, box.x + box.width + GROUP_PADDING.right);
        bottom = Math.max(bottom, box.y + box.height + GROUP_PADDING.bottom);
      }
      groupGrowth.set(scope, { ...gb, width: ceilTo(right - gb.x, grid), height: ceilTo(bottom - gb.y, grid) });
    }
    const finalBox = new Map(block.map(({ id, box }) => [id, box]));
    const offset = { x: dx, y: dy };
    const sections = collectSections(laid);
    for (const o of oriented) {
      const polyline = sections.get(o.edge.id);
      if (!polyline) continue;
      const shifted = polyline.map((p) => ({ x: p.x + offset.x, y: p.y + offset.y }));
      routes[o.edge.id] = routeFor(shifted, o, finalBox.get(o.edge.source)!, finalBox.get(o.edge.target)!, direction);
    }
  }

  const out = nodes.map((n): CanvasNode => {
    const p = positions.get(n.id);
    if (p) return { ...n, position: p };
    const g = groupGrowth.get(n.id);
    if (g && (g.width !== nodeSize(n).width || g.height !== nodeSize(n).height)) {
      return { ...n, width: g.width, height: g.height, style: { ...n.style, width: g.width, height: g.height } };
    }
    return n;
  });
  return { nodes: out, routes };
}

/**
 * Canvas.edge_styles after a layout: lines with a route get its bend points and sides (connection lines also the step
 * shape), lines touching a moved box lose their now misplaced bend points and fixed sides; colour, animation and
 * message-path step stay. After a full layout, stored routes of derived lines that got no new route are dropped.
 */
export function applyRoutes(
  styles: EdgeStyles, edges: CanvasEdge[], result: Pick<LayoutResult, 'routes' | 'moved'>, full: boolean,
): EdgeStyles {
  const next: EdgeStyles = { ...styles };
  const touched = new Set<string>();
  for (const edge of edges) {
    const key = styleKeyOf(edge);
    if (!key || !edge.data) continue;
    const derived = edge.data.kind !== 'flow' && edge.data.kind !== 'portal';
    const route = edge.data.kind === 'portal' ? undefined : result.routes[edge.id];
    const current = next[key];
    if (route) {
      touched.add(key);
      next[key] = derived
        ? { points: route.points, from: route.from, to: route.to }
        : { ...current, points: route.points, from: route.from, to: route.to, line: 'step' };
      continue;
    }
    if (!current || touched.has(key)) continue;
    if (!result.moved.has(edge.source) && !result.moved.has(edge.target)) continue;
    if (derived) {
      delete next[key];
      continue;
    }
    const { points: _points, from: _from, to: _to, ...rest } = current;
    const kept: EdgeStyle = { points: [], ...rest };
    if (kept.color || kept.line || kept.animate || kept.step) next[key] = kept;
    else delete next[key];
  }
  if (full) {
    for (const key of Object.keys(next)) {
      if (DERIVED_STYLE_KEY.test(key) && !touched.has(key)) delete next[key];
    }
  }
  return next;
}
