import type { Side } from './ends';
import {
  type CanvasEdge, type CanvasNode, DERIVED_STYLE_KEY, isGroupNode, isNoteNode, isObjectNode, nodeSize, snap, styleKeyOf,
} from './graph';
import {
  type Box, COLUMN_GAP, GAP, GROUP_PADDING, type Graph, type Item, LANE, type LayoutDirection, ROW_GAP,
  buildGraph, mean,
} from './layout/model';
import {
  type ColumnX, countCrossings, type FrameSide, frameEdges, lineLength, planLanes, routeAll, stackKey,
} from './layout/route';
import { type GroupFrame, placeRows } from './layout/rows';
import type { EdgeStyle, EdgeStyles, Point } from './types';

export { layerOf, NETWORK_ICONS, type LayoutDirection } from './layout/model';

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

/** Group padding in the frame: x along the flow, y across it (DOWN swaps the axes). */
function framePadding(direction: LayoutDirection) {
  const p = GROUP_PADDING;
  return direction === 'RIGHT'
    ? { x0: p.left, x1: p.right, y0: p.top, y1: p.bottom }
    : { x0: p.top, x1: p.bottom, y0: p.left, y1: p.right };
}

/** Sweeps over the sibling order (the best one by crossings wins), like the layer sweeps of dagre or ELK. */
const SWEEPS = 6;
/** Transpose tries: at most this many, and fewer on big drawings (each try routes and counts all lines again). */
const MAX_TRANSPOSE = 300;
const TRANSPOSE_WORK = 30000;

interface Attempt {
  positions: Map<string, Point>;
  routes: Record<string, EdgeRoute>;
  score: number;
}

/**
 * Column x positions, snapping, routing (in the frame) and the result in canvas coordinates, with a score: crossings
 * first, then the total length of the lines.
 */
function finish(
  g: Graph, edges: CanvasEdge[], grid: number, direction: LayoutDirection, chainOf: (id: string) => string[],
  frames: ReadonlyMap<string, GroupFrame>,
): Attempt {
  const items = g.items;
  const columns = [...new Set([...items.values()].map((i) => i.col))].sort((a, b) => a - b);
  const segments = frameEdges(edges, items);
  const { plan, lanes } = planLanes(segments, columns);
  const pad = framePadding(direction);

  // Column x positions; snapped along the flow, centred on the grid across it
  const colX: ColumnX = new Map();
  const widthOf = new Map<number, number>();
  for (const i of items.values()) widthOf.set(i.col, Math.max(widthOf.get(i.col) ?? 0, i.w));
  let x = 0;
  for (const col of columns) {
    const width = widthOf.get(col)!;
    // Between the boxes of one stack only a small gap (plus room for lanes, if any)
    const next = columns[columns.indexOf(col) + 1];
    const inStack = next !== undefined && next - col < 0.005;
    const lanesWidth = lanes.get(col)!.groups.length * LANE;
    // Room for the padding of group boxes that end or start between two columns
    const groupEdge = [...frames.values()].some((f) => next !== undefined && (Math.abs(f.hi - col) < 0.0099 || Math.abs(f.lo - next) < 1e-9))
      ? pad.x0 + pad.x1 + 2 * (grid || 0) : 0;
    const gapAfter = inStack
      ? Math.max(ROW_GAP + 16, lanesWidth + 24)
      : Math.max(COLUMN_GAP, lanesWidth + 50, groupEdge + lanesWidth + 20);
    const x0 = snap(x, grid);
    colX.set(col, { x0, x1: x0 + width, gapAfter });
    x = x0 + width + gapAfter;
  }
  const top = Math.min(...[...items.values()].map((i) => i.y));
  for (const item of items.values()) {
    item.x = colX.get(item.col)!.x0;
    item.y = snap(item.y - top + item.h / 2, grid) - item.h / 2;
  }
  // Snapping may let neighbours touch: keep a gap
  const byCol = new Map<number, Item[]>();
  for (const i of items.values()) byCol.set(i.col, [...(byCol.get(i.col) ?? []), i]);
  for (const list of byCol.values()) {
    list.sort((a, b) => a.y - b.y);
    for (let k = 1; k < list.length; k++) {
      const min = list[k - 1].y + list[k - 1].h + ROW_GAP / 2;
      if (list[k].y < min) list[k].y = snap(min + list[k].h / 2 + (grid || 1) / 2, grid) - list[k].h / 2;
    }
  }

  const obstacles = new Map<number, Box[]>();
  for (const [col, list] of byCol) obstacles.set(col, list.map((i) => ({ x: i.x, y: i.y, width: i.w, height: i.h })));
  // Group boxes are obstacles in every column they reach
  const groups = new Map<string, Item[]>();
  for (const i of items.values()) for (const gid of chainOf(i.id)) groups.set(gid, [...(groups.get(gid) ?? []), i]);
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
    if (!i.stackParent) continue;
    const key = stackKey(i.stackParent, i.stackCol ?? 0);
    stackTops.set(key, Math.min(stackTops.get(key) ?? Infinity, i.y));
  }
  const frameRoutes = routeAll(segments, columns, colX, obstacles, plan, lanes, stackTops);
  const lines = [...frameRoutes.values()].map((r) => r.line);
  const score = countCrossings(lines) * 100000 + lines.reduce((s, l) => s + lineLength(l), 0);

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
  return { positions, routes, score };
}

/**
 * Sort key of every box for the next sweep: the mean height of its neighbours outside its own band links (the lines
 * that can cross), or its own height when it has none.
 */
function nextRank(g: Graph): Map<string, number> {
  const rank = new Map<string, number>();
  for (const item of g.items.values()) {
    const near = [...(g.peers.get(item.id) ?? [])]
      .filter((p) => g.hostOf.get(item.id) !== p && g.hostOf.get(p) !== item.id)
      .map((p) => g.items.get(p)!)
      .filter(Boolean);
    rank.set(item.id, near.length ? mean(near.map((p) => p.y + p.h / 2)) : item.y + item.h / 2);
  }
  return rank;
}

/**
 * Lays out `objects` (object nodes only) in columns and rows and routes `edges` between them. Returns frame-free
 * results: absolute positions (top-left, before snapping is applied by the caller) and routes in canvas coordinates.
 */
function columnLayout(
  objects: CanvasNode[], edges: CanvasEdge[], grid: number, direction: LayoutDirection,
  chainOf: (id: string) => string[] = () => [],
): { positions: Map<string, Point>; routes: Record<string, EdgeRoute> } {
  const g = buildGraph(objects, edges, direction);
  const pad = framePadding(direction);
  // Rows layout (top to bottom): leaves under one box are stacked, so the drawing does not grow too wide
  const options = {
    chainOf, stack: direction === 'DOWN', pad: { y0: pad.y0, y1: pad.y1 }, margin: 2 * (grid || 0) + 4,
  };
  const run = (rank: ReadonlyMap<string, number>, order?: ReadonlyMap<string, number>) => {
    const rows = placeRows(g, { ...options, rank, order });
    return { ...finish(g, edges, grid, direction, chainOf, rows.frames), siblings: rows.siblings };
  };
  // 1. Barycentre sweeps
  let rank: ReadonlyMap<string, number> = new Map();
  let best: (Attempt & { siblings: string[][] }) | undefined;
  let bestRank = rank;
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const attempt = run(rank);
    if (!best || attempt.score < best.score - 1e-6) {
      best = attempt;
      bestRank = rank;
    }
    rank = nextRank(g);
  }
  // 2. Transpose (as in Graphviz dot): swap two neighbouring siblings, keep it when the score drops. The number of
  // tries is fixed by the size of the drawing (not by time), so the result is the same on every run.
  let budget = Math.min(MAX_TRANSPOSE, Math.floor(TRANSPOSE_WORK / (g.items.size + edges.length)));
  let order = new Map<string, number>();
  best!.siblings.forEach((list) => list.forEach((id, i) => order.set(id, i)));
  for (let pass = 0, improved = true; improved && pass < 4 && budget > 0; pass++) {
    improved = false;
    for (const list of best!.siblings.map((l) => [...l])) {
      for (let i = 0; i + 1 < list.length && budget > 0; i++) {
        const trial = new Map(order);
        trial.set(list[i], order.get(list[i + 1])!);
        trial.set(list[i + 1], order.get(list[i])!);
        budget -= 1;
        const attempt = run(bestRank, trial);
        if (attempt.score < best!.score - 1e-6) {
          best = attempt;
          order = trial;
          [list[i], list[i + 1]] = [list[i + 1], list[i]];
          improved = true;
        }
      }
    }
  }
  return { positions: best!.positions, routes: best!.routes };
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

/**
 * A group without members that is drawn around objects (they lie inside it, but were never moved into it) keeps them:
 * what looks like belonging together stays together, instead of an empty box below the drawing.
 */
function adoptIntoEmptyGroups(nodes: CanvasNode[]): CanvasNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const empty = nodes.filter((g) => isGroupNode(g) && !nodes.some((n) => n.parentId === g.id));
  if (!empty.length) return nodes;
  const boxes = new Map(empty.map((g) => [g.id, boxOf(g, byId)]));
  const adopted = new Map<string, string>();
  for (const n of nodes) {
    if (!isObjectNode(n) || n.parentId) continue;
    const b = boxOf(n, byId);
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const inside = empty.filter((g) => {
      const gb = boxes.get(g.id)!;
      return cx >= gb.x && cx <= gb.x + gb.width && cy >= gb.y && cy <= gb.y + gb.height;
    }).sort((a, c) => boxes.get(a.id)!.width * boxes.get(a.id)!.height - boxes.get(c.id)!.width * boxes.get(c.id)!.height);
    if (inside.length) adopted.set(n.id, inside[0].id);
  }
  if (!adopted.size) return nodes;
  return nodes.map((n) => {
    const gid = adopted.get(n.id);
    if (!gid) return n;
    const gb = boxes.get(gid)!;
    return { ...n, parentId: gid, position: { x: n.position.x - gb.x, y: n.position.y - gb.y } } as CanvasNode;
  });
}

function layoutAll(
  original: CanvasNode[], edges: CanvasEdge[], grid: number, direction: LayoutDirection,
): Omit<LayoutResult, 'moved'> {
  const nodes = adoptIntoEmptyGroups(original);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const objects = nodes.filter(isObjectNode);
  /** Groups around an object, outermost first. */
  const chainOf = (id: string) => {
    const chain: string[] = [];
    for (let g = byId.get(id)?.parentId; g; g = byId.get(g)?.parentId) chain.unshift(g);
    return chain;
  };
  const { positions, routes } = columnLayout(objects, edges, grid, direction, chainOf);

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
    const laid = columnLayout(members, inner, grid, direction);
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
