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

/** Orthogonal route of a line: bend points (canvas coordinates) and the sides it leaves and enters. */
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
const GAP = 40;
/** Vertical gap between boxes of one column, and between the bands of two hosts. */
const ROW_GAP = 24;
const BAND_GAP = 48;
/** Smallest gap between two columns; it grows with the number of vertical line lanes it has to hold. */
const COLUMN_GAP = 90;
const LANE = 10;

/** Icons of device roles that mark a device as part of the network (router, switch, firewall, wireless controller). */
export const NETWORK_ICONS: ReadonlySet<string> = new Set([
  'mdi-router', 'mdi-router-network', 'mdi-switch', 'mdi-wall-fire', 'mdi-access-point-network', 'mdi-lan',
]);

/**
 * Column (layer) of a node, from the physical layer to the applications:
 * 0 circuits · 1 network devices · 2 prefixes and VLANs · 3 hosts (other devices, endpoints) · 4 VMs ·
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

const ceilTo = (v: number, grid: number) => (grid ? Math.ceil(v / grid) * grid : Math.ceil(v));
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length;

// ---------------------------------------------------------------------------------------------------------------------
// Column layout (computed in a "frame" where the flow always runs left to right; DOWN is transposed at the end)
// ---------------------------------------------------------------------------------------------------------------------

interface Item {
  id: string;
  node: CanvasNode;
  name: string;
  /** Column key (ordered); network devices get sub-columns by their distance from the hosts. */
  col: number;
  layer: number;
  w: number;
  h: number;
  x: number;
  y: number;
  placed: boolean;
  /** Column before any stacking (stacked leaves get sub-columns). */
  baseCol: number;
  /** Stacked leaf: the parent it hangs under and its place in the stack (0 = first). */
  stackParent?: string;
  stackIndex?: number;
}

interface Graph {
  items: Map<string, Item>;
  /** child -> host (service/IP -> device/VM, VM -> device) */
  hostOf: Map<string, string>;
  /** application -> services */
  servicesOf: Map<string, string[]>;
  /** undirected neighbours by any edge, for barycentres */
  peers: Map<string, Set<string>>;
  /** neighbours by connection lines only (for ordering siblings) */
  flowPeers: Map<string, Set<string>>;
  cablePeers: Map<string, Set<string>>;
}

function frameSize(n: CanvasNode, direction: LayoutDirection) {
  const s = nodeSize(n);
  return direction === 'RIGHT' ? s : { width: s.height, height: s.width };
}

function buildGraph(objects: CanvasNode[], edges: CanvasEdge[], direction: LayoutDirection): Graph {
  const ids = new Set(objects.map((n) => n.id));
  const inside = edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target);
  const cablePeers = cablePeersOf(inside);
  const items = new Map<string, Item>();
  for (const n of objects) {
    const size = frameSize(n, direction);
    const layer = layerOf(n, cablePeers);
    const name = isObjectNode(n) ? n.data.desc?.name ?? n.id : n.id;
    items.set(n.id, {
      id: n.id, node: n, name, col: layer, baseCol: layer, layer, w: size.width, h: size.height, x: 0, y: 0, placed: false,
    });
  }
  const hostOf = new Map<string, string>();
  const servicesOf = new Map<string, string[]>();
  const addService = (app: string, svc: string) => {
    const list = servicesOf.get(app) ?? [];
    if (!list.includes(svc)) list.push(svc);
    servicesOf.set(app, list);
  };
  for (const e of inside) {
    if (e.data?.kind === 'runs_on') hostOf.set(e.source, e.target);
    if (e.data?.kind === 'part_of') addService(e.target, e.source);
  }
  // Also from the objects themselves, so hidden "runs on"/"part of" lines do not change the layout
  for (const n of objects) {
    if (!isObjectNode(n) || !n.data.desc) continue;
    const d = n.data.desc;
    const host = d.service?.parent_key || d.host_key || null;
    if (host && ids.has(host) && !hostOf.has(n.id)) hostOf.set(n.id, host);
    for (const svc of d.application?.service_keys ?? []) if (ids.has(svc)) addService(n.id, svc);
  }
  const peers = new Map<string, Set<string>>();
  const flowPeers = new Map<string, Set<string>>();
  const link = (m: Map<string, Set<string>>, a: string, b: string) => {
    if (!m.has(a)) m.set(a, new Set());
    if (!m.has(b)) m.set(b, new Set());
    m.get(a)!.add(b);
    m.get(b)!.add(a);
  };
  for (const e of inside) {
    link(peers, e.source, e.target);
    if (e.data?.kind === 'flow' || e.data?.kind === 'portal') link(flowPeers, e.source, e.target);
  }

  // Network devices: one sub-column per cable hop from the hosts (switch next to the hosts, router further left)
  const hostsSet = new Set([...items.values()].filter((i) => i.layer === 3).map((i) => i.id));
  const dist = new Map<string, number>();
  let frontier = [...hostsSet];
  for (let d = 1; frontier.length && d < 10; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const p of cablePeers.get(id) ?? []) {
        if (items.get(p)?.layer === 1 && !dist.has(p)) {
          dist.set(p, d);
          next.push(p);
        }
      }
    }
    frontier = next;
  }
  for (const item of items.values()) {
    if (item.layer === 1) item.col = item.baseCol = 1 + (10 - (dist.get(item.id) ?? 1)) / 100;
  }
  return { items, hostOf, servicesOf, peers, flowPeers, cablePeers };
}

/** Place items near their target centre (barycentre), in target order, without overlapping each other. */
function placeByTarget(entries: Array<{ item: Item; target: number }>) {
  entries.sort((a, b) => a.target - b.target || byName(a.item.name, b.item.name));
  let bottom = -Infinity;
  for (const { item, target } of entries) {
    item.y = Math.max(target - item.h / 2, bottom === -Infinity ? -Infinity : bottom + ROW_GAP);
    item.placed = true;
    bottom = item.y + item.h;
  }
}

/**
 * Rows like a flowchart: every host gets a band, its VMs right of it, the services of each VM right of that VM, the
 * applications right of their first service. Networks and network devices sit at the height of what they connect.
 */
function placeRows(
  g: Graph, groupOf: (id: string) => string | null, rank: ReadonlyMap<string, number> = new Map(), stack = false,
) {
  const items = [...g.items.values()];
  for (const item of items) {
    item.placed = false;
    item.col = item.baseCol;
    delete item.stackParent;
    delete item.stackIndex;
  }
  const byRank = (a: Item, b: Item) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0) || byName(a.name, b.name);
  const groupKey = (item: Item) => groupOf(item.id) ?? '';
  // A group whose members hang under different parents is laid out on its own (its members become band roots), so
  // that the group stays one block instead of a box across other bands
  const parentOf = (item: Item) => {
    const host = g.hostOf.get(item.id);
    return host && g.items.has(host) && g.items.get(host)!.layer < item.layer ? host : null;
  };
  const parentsByGroup = new Map<string, Set<string>>();
  for (const item of items) {
    const grp = groupOf(item.id);
    if (!grp) continue;
    const set = parentsByGroup.get(grp) ?? new Set<string>();
    set.add(parentOf(item) ?? '');
    parentsByGroup.set(grp, set);
  }
  const detached = (item: Item) => {
    const grp = groupOf(item.id);
    return !!grp && (parentsByGroup.get(grp)?.size ?? 0) > 1;
  };
  const childrenOf = new Map<string, Item[]>();
  for (const item of items) {
    // Only "downstream" children: VMs of a device, services/IPs of a device or VM
    const host = parentOf(item);
    if (!host || detached(item)) continue;
    childrenOf.set(host, [...(childrenOf.get(host) ?? []), item]);
  }
  // Members of one group next to each other, then by layer and neighbours
  for (const list of childrenOf.values()) {
    list.sort((a, b) => byName(groupKey(a), groupKey(b)) || a.layer - b.layer || byRank(a, b));
  }
  /**
   * Stacked leaves (rows layout): when all children of a box are leaves of one type, they are placed one behind the
   * other along the flow instead of side by side, like the "leaves stacked" policy of tree layouts. Keeps it narrow.
   */
  const stacked = (item: Item) => {
    const kids = childrenOf.get(item.id) ?? [];
    return stack && kids.length > 1 && kids.every((k) => !childrenOf.has(k.id) && k.layer === kids[0].layer);
  };

  /** Height of the subtree right of `item` (its children and theirs). */
  const subtree = (item: Item): number => {
    const kids = childrenOf.get(item.id) ?? [];
    if (!kids.length) return item.h;
    if (stacked(item)) return Math.max(item.h, ...kids.map((k) => k.h));
    const inner = kids.reduce((s, k) => s + subtree(k), 0) + ROW_GAP * (kids.length - 1);
    return Math.max(item.h, inner);
  };
  /** Place the children of `item` from `top`, each centred on its own subtree. */
  const placeKids = (item: Item, top: number, height: number) => {
    const kids = childrenOf.get(item.id) ?? [];
    if (stacked(item)) {
      kids.forEach((k, i) => {
        k.y = top + (height - k.h) / 2;
        k.placed = true;
        k.col = k.baseCol + i / 1000;
        k.stackParent = item.id;
        k.stackIndex = i;
      });
      return;
    }
    const inner = kids.reduce((s, k) => s + subtree(k), 0) + ROW_GAP * Math.max(0, kids.length - 1);
    let y = top + (height - inner) / 2;
    for (const k of kids) {
      const h = subtree(k);
      k.y = y + (h - k.h) / 2;
      k.placed = true;
      placeKids(k, y, h);
      y += h + ROW_GAP;
    }
  };

  // Band roots: network devices that run services (top), hosts, VMs without a host, services without a host
  const isChild = (item: Item) => !!parentOf(item) && !detached(item);
  const roots = [
    ...items.filter((i) => i.layer === 1 && childrenOf.has(i.id)).sort(byRank),
    ...items.filter((i) => i.layer === 3)
      .sort((a, b) => byName(groupKey(a), groupKey(b)) || byRank(a, b)),
    ...items.filter((i) => (i.layer === 4 || i.layer === 5) && !isChild(i))
      .sort((a, b) => byName(groupKey(a), groupKey(b)) || a.layer - b.layer || byRank(a, b)),
  ];
  let top = 0;
  let previousGroup: string | null | undefined;
  for (const root of roots) {
    const group = groupOf(root.id);
    if (previousGroup !== undefined && group !== previousGroup) top += GROUP_PADDING.top + GROUP_PADDING.bottom;
    previousGroup = group;
    const height = subtree(root);
    if (root.layer >= 3) {
      root.y = top + (height - root.h) / 2;
      root.placed = true;
    }
    placeKids(root, top, height);
    top += height + BAND_GAP;
  }

  // Applications next to their first (topmost) service
  const apps = items.filter((i) => i.layer === 6);
  const center = (i: Item) => i.y + i.h / 2;
  placeByTarget(apps.filter((a) => (g.servicesOf.get(a.id) ?? []).some((s) => g.items.get(s)?.placed)).map((item) => ({
    item,
    target: Math.min(...(g.servicesOf.get(item.id) ?? []).map((s) => g.items.get(s)).filter((s) => s?.placed).map((s) => center(s!))),
  })));

  // Columns left of the hosts and the rest: at the mean height of their placed neighbours
  const byBarycentre = (filter: (i: Item) => boolean) => {
    const todo = items.filter((i) => filter(i) && !i.placed);
    const entries = todo.flatMap((item) => {
      const near = [...(g.peers.get(item.id) ?? [])].map((p) => g.items.get(p)).filter((p): p is Item => !!p?.placed);
      return near.length ? [{ item, target: mean(near.map(center)) }] : [];
    });
    if (!entries.length) return;
    placeByTarget(entries);
  };
  byBarycentre((i) => i.layer === 2 && isObjectNode(i.node) && i.node.data.desc?.type === 'prefix');
  byBarycentre((i) => i.layer === 2);
  const netCols = [...new Set(items.filter((i) => i.layer === 1).map((i) => i.col))].sort((a, b) => b - a);
  for (const col of netCols) byBarycentre((i) => i.col === col);
  byBarycentre((i) => i.layer === 0);
  byBarycentre((i) => i.layer === 7);
  byBarycentre(() => true);

  // Whatever is still unplaced goes below its column
  const bottomOf = new Map<number, number>();
  for (const i of items) if (i.placed) bottomOf.set(i.col, Math.max(bottomOf.get(i.col) ?? -Infinity, i.y + i.h));
  for (const i of items.filter((x) => !x.placed).sort((a, b) => byName(a.name, b.name))) {
    const below = bottomOf.get(i.col);
    i.y = below === undefined || below === -Infinity ? 0 : below + ROW_GAP;
    i.placed = true;
    bottomOf.set(i.col, i.y + i.h);
  }

  // Resolve overlaps inside every column (barycentre placement of different groups may collide)
  const cols = new Map<number, Item[]>();
  for (const i of items) cols.set(i.col, [...(cols.get(i.col) ?? []), i]);
  for (const list of cols.values()) {
    list.sort((a, b) => a.y - b.y || byName(a.name, b.name));
    for (let k = 1; k < list.length; k++) {
      const prev = list[k - 1];
      const gap = groupOf(prev.id) !== groupOf(list[k].id) ? GROUP_PADDING.top + GROUP_PADDING.bottom : ROW_GAP;
      if (list[k].y < prev.y + prev.h + gap) list[k].y = prev.y + prev.h + gap;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Orthogonal routing through the gaps between the columns
// ---------------------------------------------------------------------------------------------------------------------

interface Segment {
  edge: CanvasEdge;
  /** item the line leaves from in the frame (left to right) and enters */
  first: Item;
  second: Item;
  flipped: boolean;
  same: boolean;
}

interface Channel {
  /** lane groups in this channel (one vertical line each), in order */
  groups: string[];
}

function frameEdges(edges: CanvasEdge[], items: Map<string, Item>): Segment[] {
  const result: Segment[] = [];
  for (const edge of edges) {
    const s = items.get(edge.source);
    const t = items.get(edge.target);
    if (!s || !t || s === t) continue;
    const flipped = s.col > t.col;
    result.push({ edge, first: flipped ? t : s, second: flipped ? s : t, flipped, same: s.col === t.col });
  }
  return result;
}

const laneOf = (edge: CanvasEdge) => (edge.data && 'lane' in edge.data ? edge.data.lane ?? 0 : 0);

/**
 * Routes every line with right angles: out of the right side, down or up in the gap after the column, across further
 * columns along a free row gap, into the left side of the target. Lines inside one column go out and back in on the
 * right. Lines from the same box share their vertical lane (a fan-out like a flowchart).
 */
type FrameSide = 'right' | 'left' | 'top';

function routeAll(
  segments: Segment[], columns: number[], colX: Map<number, { x0: number; x1: number; gapAfter: number }>,
  obstacles: Map<number, Box[]>, plan: Map<string, { first: string; second?: string }>, lanes: Map<number, Channel>,
  stackTops: ReadonlyMap<string, number>,
): Map<string, { points: Point[]; from: FrameSide; to: FrameSide }> {
  const routes = new Map<string, { points: Point[]; from: FrameSide; to: FrameSide }>();
  const laneX = (col: number, group: string) => {
    const c = colX.get(col)!;
    const list = lanes.get(col)!.groups;
    const i = list.indexOf(group);
    const width = (list.length - 1) * LANE;
    return Math.round(c.x1 + c.gapAfter / 2 - width / 2 + i * LANE);
  };
  const usedTracks = new Map<number, number>();
  for (const seg of segments) {
    const { first, second, edge } = seg;
    const shift = laneOf(edge) * LANE_GAP;
    const p = plan.get(edge.id)!;
    const a = anchorPoint({ x: first.x, y: first.y, width: first.w, height: first.h }, 'right', shift);
    const bSide = seg.same ? 'right' : 'left';
    const b = anchorPoint({ x: second.x, y: second.y, width: second.w, height: second.h }, bSide, shift);
    const ia = columns.indexOf(first.col);
    const ib = columns.indexOf(second.col);
    let points: Point[];
    if (second.stackParent === first.id && (second.stackIndex ?? 0) > 0) {
      // Further boxes of a stack: along a bus line just before the stack, into the side of each box
      const bus = (stackTops.get(first.id) ?? second.y) - ROW_GAP / 2;
      const end = anchorPoint({ x: second.x, y: second.y, width: second.w, height: second.h }, 'top');
      const x = laneX(first.col, p.first);
      points = [{ x, y: a.y }, { x, y: bus }, { x: end.x, y: bus }];
      routes.set(edge.id, { points, from: 'right', to: 'top' });
      continue;
    }
    if (seg.same || ib === ia + 1) {
      const x = laneX(first.col, p.first);
      points = Math.abs(a.y - b.y) < 0.5 && !seg.same ? [] : [{ x, y: a.y }, { x, y: b.y }];
    } else {
      // A row gap free in every column in between
      const between = columns.slice(ia + 1, ib).flatMap((c) => obstacles.get(c) ?? []);
      const blocked = (y: number) => between.some((o) => y > o.y - 6 && y < o.y + o.height + 6);
      const candidates = [a.y, b.y, ...between.flatMap((o) => [o.y - 12, o.y + o.height + 12])];
      let track = candidates
        .filter((y) => !blocked(y))
        .sort((u, v) => Math.abs(u - a.y) + Math.abs(u - b.y) - (Math.abs(v - a.y) + Math.abs(v - b.y)))[0] ?? a.y;
      // Lines sharing a track are drawn side by side
      const key = Math.round(track);
      const n = usedTracks.get(key) ?? 0;
      usedTracks.set(key, n + 1);
      if (n && track !== a.y && track !== b.y) {
        const moved = track + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 6;
        if (!blocked(moved)) track = moved;
      }
      const x1 = laneX(first.col, p.first);
      const x2 = laneX(columns[ib - 1], p.second!);
      points = [{ x: x1, y: a.y }, { x: x1, y: track }, { x: x2, y: track }, { x: x2, y: b.y }]
        .filter((pt, i, all) => i === 0 || pt.x !== all[i - 1].x || pt.y !== all[i - 1].y);
      // Drop corners that are not corners (track at the height of an end)
      points = points.filter((pt, i, all) => {
        const prev = i === 0 ? a : all[i - 1];
        const next = i === all.length - 1 ? b : all[i + 1];
        return !((prev.x === pt.x && pt.x === next.x) || (prev.y === pt.y && pt.y === next.y));
      });
    }
    routes.set(edge.id, { points, from: 'right', to: bSide });
  }
  return routes;
}

/** Lane groups per channel: lines leaving the same box share a lane, lines entering the same box share one. */
function planLanes(segments: Segment[], columns: number[]): { plan: Map<string, { first: string; second?: string }>; lanes: Map<number, Channel> } {
  const plan = new Map<string, { first: string; second?: string }>();
  // Sort key per lane group: lines to the next columns next to the column (by height), then loops inside the column,
  // nested (short spans inside), so that lanes cross as little as possible
  const order = new Map<number, Map<string, number>>();
  const add = (col: number, group: string, key: number) => {
    const m = order.get(col) ?? new Map<string, number>();
    if (!m.has(group)) m.set(group, key);
    order.set(col, m);
  };
  const spans = new Map<string, { lo: number; hi: number }>();
  for (const seg of segments) {
    const ia = columns.indexOf(seg.first.col);
    const ib = columns.indexOf(seg.second.col);
    const lane = laneOf(seg.edge);
    if (seg.same) {
      const group = `same:${seg.edge.id}:${lane}`;
      const span = spans.get(group) ?? { lo: Infinity, hi: -Infinity };
      for (const y of [seg.first.y, seg.second.y]) {
        span.lo = Math.min(span.lo, y);
        span.hi = Math.max(span.hi, y);
      }
      spans.set(group, span);
      plan.set(seg.edge.id, { first: group });
      continue;
    }
    const first = `out:${seg.first.id}:${lane}`;
    add(seg.first.col, first, seg.first.y);
    if (!seg.same && ib > ia + 1 && seg.second.stackParent !== seg.first.id) {
      const second = `in:${seg.second.id}:${lane}`;
      add(columns[ib - 1], second, seg.second.y);
      plan.set(seg.edge.id, { first, second });
    } else {
      plan.set(seg.edge.id, { first });
    }
  }
  for (const seg of segments) {
    if (!seg.same) continue;
    const group = plan.get(seg.edge.id)!.first;
    const span = spans.get(group)!;
    add(seg.first.col, group, 1e9 + (span.hi - span.lo));
  }
  const lanes = new Map<number, Channel>();
  for (const col of columns) {
    const m = order.get(col) ?? new Map();
    lanes.set(col, { groups: [...m.entries()].sort((a, b) => a[1] - b[1]).map(([g]) => g) });
  }
  return { plan, lanes };
}

/** Group padding in the frame: x along the flow, y across it (DOWN swaps the axes). */
function framePadding(direction: LayoutDirection) {
  const p = GROUP_PADDING;
  return direction === 'RIGHT'
    ? { x0: p.left, x1: p.right, y0: p.top, y1: p.bottom }
    : { x0: p.top, x1: p.bottom, y0: p.left, y1: p.right };
}

/**
 * Groups must not overlap each other or boxes that are not their members. Whatever is in the way is pushed further
 * across the flow (with everything after it in its column), until nothing overlaps any more.
 */
function separateGroups(
  items: Item[], groupChain: (id: string) => string[], pad: { x0: number; x1: number; y0: number; y1: number }, grid: number,
) {
  const margin = Math.max(grid, 4);
  const memberOf = new Map(items.map((i) => [i.id, new Set(groupChain(i.id))]));
  const groupIds = [...new Set(items.flatMap((i) => [...memberOf.get(i.id)!]))];
  if (!groupIds.length) return;
  const boxOfGroup = (gid: string) => {
    const members = items.filter((i) => memberOf.get(i.id)!.has(gid));
    // Nested groups: the inner box plus the outer padding
    const depth = (i: Item) => [...memberOf.get(i.id)!].indexOf(gid);
    const extra = Math.max(0, ...members.map(depth)) * (pad.y0 + pad.y1) / 2;
    return {
      x: Math.min(...members.map((m) => m.x)) - pad.x0 - extra - margin,
      y: Math.min(...members.map((m) => m.y)) - pad.y0 - extra - margin,
      x2: Math.max(...members.map((m) => m.x + m.w)) + pad.x1 + extra + margin,
      y2: Math.max(...members.map((m) => m.y + m.h)) + pad.y1 + extra + margin,
      members,
    };
  };
  const hit = (a: { x: number; y: number; x2: number; y2: number }, b: { x: number; y: number; x2: number; y2: number }) =>
    a.x < b.x2 && b.x < a.x2 && a.y < b.y2 && b.y < a.y2;
  /** Push `targets` and everything below them in their columns down by `dy`. */
  const push = (targets: Item[], dy: number) => {
    const step = grid ? Math.ceil(dy / grid) * grid : dy;
    const from = new Map<number, number>();
    for (const t of targets) from.set(t.col, Math.min(from.get(t.col) ?? Infinity, t.y));
    for (const i of items) {
      const start = from.get(i.col);
      if (start !== undefined && i.y >= start - 0.5) i.y += step;
    }
  };
  for (let round = 0; round < 200; round++) {
    const boxes = groupIds.map((gid) => ({ gid, ...boxOfGroup(gid) }));
    let fixed = false;
    // A box that is not a member of the group
    for (const b of boxes) {
      const intruder = items.find((i) => !memberOf.get(i.id)!.has(b.gid)
        && hit(b, { x: i.x, y: i.y, x2: i.x + i.w, y2: i.y + i.h }));
      if (!intruder) continue;
      const top = Math.min(...b.members.map((m) => m.y));
      if (intruder.y + intruder.h / 2 >= top) push([intruder], b.y2 - intruder.y + ROW_GAP / 2);
      else push(b.members, intruder.y + intruder.h + ROW_GAP / 2 - b.y);
      fixed = true;
      break;
    }
    if (fixed) continue;
    // Two groups, neither inside the other
    outer: for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        const nested = a.members.every((m) => memberOf.get(m.id)!.has(b.gid)) || b.members.every((m) => memberOf.get(m.id)!.has(a.gid));
        if (nested || !hit(a, b)) continue;
        const [upper, lower] = a.y <= b.y ? [a, b] : [b, a];
        push(lower.members.filter((m) => !upper.members.includes(m)), upper.y2 - lower.y + ROW_GAP / 2);
        fixed = true;
        break outer;
      }
    }
    if (!fixed) return;
  }
}

/**
 * Lays out `objects` (object nodes only) in columns and rows and routes `edges` between them. Returns frame-free
 * results: absolute positions (top-left, before snapping is applied by the caller) and routes in canvas coordinates.
 */
function columnLayout(
  objects: CanvasNode[], edges: CanvasEdge[], grid: number, direction: LayoutDirection,
  groupOf: (id: string) => string | null, groupChain: (id: string) => string[] = () => [],
): { positions: Map<string, Point>; routes: Record<string, EdgeRoute> } {
  const g = buildGraph(objects, edges, direction);
  // Rows layout (top to bottom): leaves under one box are stacked, so the drawing does not grow too wide
  const stack = direction === 'DOWN';
  placeRows(g, groupOf, new Map(), stack);
  // A few sweeps: order siblings by the mean height of their neighbours (shorter lines, fewer crossings)
  for (let sweep = 0; sweep < 3; sweep++) {
    const rank = new Map<string, number>();
    for (const item of g.items.values()) {
      const near = [...(g.flowPeers.get(item.id) ?? [])].map((p) => g.items.get(p)!).filter(Boolean);
      rank.set(item.id, near.length ? mean(near.map((p) => p.y + p.h / 2)) : item.y + item.h / 2);
    }
    placeRows(g, groupOf, rank, stack);
  }
  const items = g.items;
  const columns = [...new Set([...items.values()].map((i) => i.col))].sort((a, b) => a - b);
  const segments = frameEdges(edges, items);
  const { plan, lanes } = planLanes(segments, columns);

  // Column x positions; snapped along the flow, centred on the grid across it
  const colX = new Map<number, { x0: number; x1: number; gapAfter: number }>();
  let x = 0;
  for (const col of columns) {
    const width = Math.max(...[...items.values()].filter((i) => i.col === col).map((i) => i.w));
    // Between the boxes of one stack only a small gap (plus room for lanes, if any)
    const next = columns[columns.indexOf(col) + 1];
    const inStack = next !== undefined && next - col < 0.01;
    const lanesWidth = lanes.get(col)!.groups.length * LANE;
    const gapAfter = inStack ? Math.max(ROW_GAP + 16, lanesWidth + 24) : Math.max(COLUMN_GAP, lanesWidth + 50);
    const x0 = snap(x, grid);
    colX.set(col, { x0, x1: x0 + width, gapAfter });
    x = x0 + width + gapAfter;
  }
  const top = Math.min(...[...items.values()].map((i) => i.y));
  for (const item of items.values()) {
    item.x = colX.get(item.col)!.x0;
    item.y = snap(item.y - top + item.h / 2, grid) - item.h / 2;
  }
  // Snapping may let neighbours touch: keep the gaps
  const byCol = new Map<number, Item[]>();
  for (const i of items.values()) byCol.set(i.col, [...(byCol.get(i.col) ?? []), i]);
  for (const list of byCol.values()) {
    list.sort((a, b) => a.y - b.y);
    for (let k = 1; k < list.length; k++) {
      const min = list[k - 1].y + list[k - 1].h + ROW_GAP / 2;
      if (list[k].y < min) list[k].y = snap(min + list[k].h / 2 + (grid || 1) / 2, grid) - list[k].h / 2;
    }
  }

  separateGroups([...items.values()], groupChain, framePadding(direction), grid);

  const obstacles = new Map<number, Box[]>();
  for (const [col, list] of byCol) obstacles.set(col, list.map((i) => ({ x: i.x, y: i.y, width: i.w, height: i.h })));
  // Group boxes are obstacles in every column they reach
  const groups = new Map<string, Item[]>();
  for (const i of items.values()) {
    const grp = groupOf(i.id);
    if (grp) groups.set(grp, [...(groups.get(grp) ?? []), i]);
  }
  const pad = framePadding(direction);
  for (const members of groups.values()) {
    const box = {
      x: Math.min(...members.map((m) => m.x)) - pad.x0,
      y: Math.min(...members.map((m) => m.y)) - pad.y0,
      width: 0, height: 0,
    };
    box.width = Math.max(...members.map((m) => m.x + m.w)) + pad.x1 - box.x;
    box.height = Math.max(...members.map((m) => m.y + m.h)) + pad.y1 - box.y;
    for (const col of columns) {
      const c = colX.get(col)!;
      if (box.x < c.x1 && box.x + box.width > c.x0) obstacles.get(col)!.push(box);
    }
  }

  const stackTops = new Map<string, number>();
  for (const i of items.values()) {
    if (i.stackParent) stackTops.set(i.stackParent, Math.min(stackTops.get(i.stackParent) ?? Infinity, i.y));
  }
  const frameRoutes = routeAll(segments, columns, colX, obstacles, plan, lanes, stackTops);

  // Back to canvas coordinates
  const toCanvas = (p: Point): Point => (direction === 'RIGHT' ? p : { x: p.y, y: p.x });
  const side = (s: FrameSide): Side => {
    if (direction === 'RIGHT') return s;
    return ({ right: 'bottom', left: 'top', top: 'left' } as const)[s];
  };
  const positions = new Map<string, Point>();
  for (const i of items.values()) positions.set(i.id, toCanvas({ x: i.x, y: i.y }));
  const routes: Record<string, EdgeRoute> = {};
  for (const seg of segments) {
    const r = frameRoutes.get(seg.edge.id)!;
    let points = r.points.map(toCanvas);
    let from = side(r.from);
    let to = side(r.to);
    if (seg.flipped) {
      points = [...points].reverse();
      [from, to] = [to, from];
    }
    routes[seg.edge.id] = { points, from, to };
  }
  return { positions, routes };
}

/**
 * Automatic layout in columns – network devices, networks, hosts, VMs, services, applications – with one band of rows
 * per host (its VMs right of it, their services right of them), like a flowchart. Groups wrap their members, notes
 * keep their place unless a box would cover them. Every line between laid-out objects gets an orthogonal route.
 */
export async function autoLayout(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  grid: number,
  options: LayoutOptions = {},
): Promise<LayoutResult> {
  const direction = options.direction ?? 'RIGHT';
  if (!nodes.length) return { nodes: [], routes: {}, moved: new Set() };
  const result = options.only
    ? layoutSelection(nodes, edges, grid, direction, options.only)
    : layoutAll(nodes, edges, grid, direction);
  const before = new Map(nodes.map((n) => [n.id, n.position]));
  const moved = new Set<string>();
  for (const n of result.nodes) {
    const p = before.get(n.id);
    if (!p || p.x !== n.position.x || p.y !== n.position.y) moved.add(n.id);
  }
  return { ...result, moved };
}

function layoutAll(
  nodes: CanvasNode[], edges: CanvasEdge[], grid: number, direction: LayoutDirection,
): Omit<LayoutResult, 'moved'> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const objects = nodes.filter(isObjectNode);
  // Innermost group of an object (used to keep the members of a group together)
  const groupOf = (id: string) => byId.get(id)?.parentId ?? null;
  /** Groups around an object, innermost first. */
  const groupChain = (id: string) => {
    const chain: string[] = [];
    for (let g = groupOf(id); g; g = byId.get(g)?.parentId ?? null) chain.push(g);
    return chain;
  };
  const { positions, routes } = columnLayout(objects, edges, grid, direction, groupOf, groupChain);

  // Groups: around their (laid-out) members, innermost first
  const finalAbs = new Map<string, Box>();
  for (const n of objects) finalAbs.set(n.id, { ...positions.get(n.id)!, ...nodeSize(n) });
  const depth = (n: CanvasNode): number => (n.parentId ? 1 + depth(byId.get(n.parentId)!) : 0);
  const groups = nodes.filter(isGroupNode).sort((a, b) => depth(b) - depth(a));
  for (const grp of groups) {
    const members = nodes.filter((m) => m.parentId === grp.id && finalAbs.has(m.id)).map((m) => finalAbs.get(m.id)!);
    if (!members.length) continue;
    const x0 = snap(Math.min(...members.map((m) => m.x)) - GROUP_PADDING.left - (grid || 0) / 2, grid);
    const y0 = snap(Math.min(...members.map((m) => m.y)) - GROUP_PADDING.top - (grid || 0) / 2, grid);
    const right = Math.max(...members.map((m) => m.x + m.width)) + GROUP_PADDING.right;
    const bottom = Math.max(...members.map((m) => m.y + m.height)) + GROUP_PADDING.bottom;
    finalAbs.set(grp.id, { x: x0, y: y0, width: ceilTo(right - x0, grid), height: ceilTo(bottom - y0, grid) });
  }
  // Empty groups and notes stay unless something now covers them; those move below the drawing, side by side
  const occupied = [...finalAbs.values()];
  const keep: Box[] = [];
  const kept = new Set<string>();
  const loose = nodes.filter((n) => isNoteNode(n) || (isGroupNode(n) && !finalAbs.has(n.id)));
  for (const n of loose) {
    const box = boxOf(n, byId);
    if (occupied.some((b) => overlaps(b, box)) || keep.some((b) => overlaps(b, box))) continue;
    keep.push(box);
    kept.add(n.id);
    finalAbs.set(n.id, box);
  }
  const all = [...finalAbs.values()];
  let x = snap(Math.min(0, ...all.map((b) => b.x)), grid);
  const y = ceilTo(Math.max(0, ...all.map((b) => b.y + b.height)) + GAP, grid);
  for (const n of loose) {
    if (kept.has(n.id)) continue;
    const size = nodeSize(n);
    finalAbs.set(n.id, { x, y, ...size });
    x += size.width + GAP;
  }

  const relative = (n: CanvasNode): Point => {
    const abs = finalAbs.get(n.id)!;
    const parent = n.parentId ? finalAbs.get(n.parentId) ?? boxOf(byId.get(n.parentId)!, byId) : undefined;
    return parent ? { x: abs.x - parent.x, y: abs.y - parent.y } : { x: abs.x, y: abs.y };
  };
  const out = nodes.map((n): CanvasNode => {
    if (!finalAbs.has(n.id)) return n;
    const position = relative(n);
    if (isGroupNode(n)) {
      const { width, height } = finalAbs.get(n.id)!;
      return { ...n, position, width, height, style: { ...n.style, width, height } };
    }
    if (position.x === n.position.x && position.y === n.position.y) return n;
    return { ...n, position };
  });
  return { nodes: out, routes };
}

function layoutSelection(
  nodes: CanvasNode[], edges: CanvasEdge[], grid: number, direction: LayoutDirection, only: ReadonlySet<string>,
): Omit<LayoutResult, 'moved'> {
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
  const obstacles: Box[] = nodes.filter((n) => !selected.has(n.id) && !isGroupNode(n)).map((n) => boxOf(n, byId));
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
    const inner = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    const laid = columnLayout(members, inner, grid, direction, () => null);
    const parentAbs = scope ? absolutePosition(byId.get(scope)!, byId) : { x: 0, y: 0 };
    const origin = {
      x: snap(Math.min(...members.map((m) => m.position.x)) + parentAbs.x, grid),
      y: snap(Math.min(...members.map((m) => m.position.y)) + parentAbs.y, grid),
    };
    const blockAt = (dx: number, dy: number) => members.map((m) => {
      const p = laid.positions.get(m.id)!;
      return { id: m.id, box: { x: p.x + dx, y: p.y + dy, ...nodeSize(m) } };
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
      dx = snap(Math.max(...all.map((o) => o.x + o.width)) + GAP * 2, grid);
      dy = origin.y;
      block = blockAt(dx, dy);
    }
    for (const { id, box } of block) {
      positions.set(id, { x: box.x - parentAbs.x, y: box.y - parentAbs.y });
      obstacles.push(box);
    }
    if (scope) {
      const gb = boxOf(byId.get(scope)!, byId);
      let right = gb.x + gb.width;
      let bottom = gb.y + gb.height;
      for (const { box } of block) {
        right = Math.max(right, box.x + box.width + GROUP_PADDING.right);
        bottom = Math.max(bottom, box.y + box.height + GROUP_PADDING.bottom);
      }
      groupGrowth.set(scope, { ...gb, width: ceilTo(right - gb.x, grid), height: ceilTo(bottom - gb.y, grid) });
    }
    for (const [id, r] of Object.entries(laid.routes)) {
      routes[id] = { ...r, points: r.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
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
