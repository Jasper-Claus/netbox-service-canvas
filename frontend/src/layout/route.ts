import { anchorPoint, LANE_GAP } from '../ends';
import type { CanvasEdge } from '../graph';
import type { Point } from '../types';
import { type Box, type Item, LANE, ROW_GAP, STACK_GAP } from './model';

// ---------------------------------------------------------------------------------------------------------------------
// Orthogonal routing through the gaps between the columns (in the frame: flow from left to right)
// ---------------------------------------------------------------------------------------------------------------------

export interface Segment {
  edge: CanvasEdge;
  /** item the line leaves from in the frame (left to right) and enters */
  first: Item;
  second: Item;
  flipped: boolean;
  same: boolean;
}

export interface Channel {
  /** lane groups in this channel (one vertical line each), in order */
  groups: string[];
}

export type FrameSide = 'right' | 'left' | 'top';

export interface FrameRoute {
  points: Point[];
  from: FrameSide;
  to: FrameSide;
  /** The whole drawn line: start anchor, bend points, end anchor (for scoring). */
  line: Point[];
}

export type ColumnX = Map<number, { x0: number; x1: number; gapAfter: number }>;

export function frameEdges(edges: CanvasEdge[], items: Map<string, Item>): Segment[] {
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

/** Further boxes of a stack hang on a bus line instead of a lane of their own. */
const onBus = (seg: Segment) => seg.second.stackParent === seg.first.id && (seg.second.stackIndex ?? 0) > 0;

/** Key of one stack (a parent can have several stacks side by side). */
export const stackKey = (parent: string, stackCol: number) => `${parent}#${stackCol}`;

/** Lane groups per channel: lines leaving the same box share a lane, lines entering the same box share one. */
export function planLanes(
  segments: Segment[], columns: number[],
): { plan: Map<string, { first: string; second?: string }>; lanes: Map<number, Channel> } {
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
    if (ib > ia + 1 && !onBus(seg)) {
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

const asRect = (i: Item) => ({ x: i.x, y: i.y, width: i.w, height: i.h });

/**
 * Routes every line with right angles: out of the right side, down or up in the gap after the column, across further
 * columns along a free row gap, into the left side of the target. Lines inside one column go out and back in on the
 * right. Lines from the same box share their vertical lane (a fan-out like a flowchart). Further boxes of a stack hang
 * on a bus line just before their stack and are entered from the top (in the frame).
 */
export function routeAll(
  segments: Segment[], columns: number[], colX: ColumnX, obstacles: Map<number, Box[]>,
  plan: Map<string, { first: string; second?: string }>, lanes: Map<number, Channel>, stackTops: ReadonlyMap<string, number>,
): Map<string, FrameRoute> {
  const routes = new Map<string, FrameRoute>();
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
    const a = anchorPoint(asRect(first), 'right', shift);
    const bSide = seg.same ? 'right' : 'left';
    const b = anchorPoint(asRect(second), bSide, shift);
    const ia = columns.indexOf(first.col);
    const ib = columns.indexOf(second.col);
    let points: Point[];
    if (onBus(seg)) {
      const j = second.stackCol ?? 0;
      const bus = (stackTops.get(stackKey(first.id, j)) ?? second.y) - (j ? STACK_GAP : ROW_GAP) / 2;
      const end = anchorPoint(asRect(second), 'top');
      const x = laneX(first.col, p.first);
      points = [{ x, y: a.y }, { x, y: bus }, { x: end.x, y: bus }];
      routes.set(edge.id, { points, from: 'right', to: 'top', line: [a, ...points, end] });
      continue;
    }
    if (seg.same || ib === ia + 1) {
      const x = laneX(first.col, p.first);
      points = Math.abs(a.y - b.y) < 0.5 && !seg.same ? [] : [{ x, y: a.y }, { x, y: b.y }];
    } else {
      // A row gap free in every column in between
      const blocks = mergeIntervals(columns.slice(ia + 1, ib).flatMap((c) => obstacles.get(c) ?? []));
      const blocked = (y: number) => isBlocked(blocks, y);
      const candidates = [a.y, b.y, ...blocks.flatMap(([lo, hi]) => [lo - 6, hi + 6])];
      const cost = (y: number) => Math.abs(y - a.y) + Math.abs(y - b.y);
      let track = a.y;
      let bestCost = Infinity;
      for (const y of candidates) {
        const c = cost(y);
        if ((c < bestCost || (c === bestCost && y < track)) && !blocked(y)) {
          track = y;
          bestCost = c;
        }
      }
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
    routes.set(edge.id, { points, from: 'right', to: bSide, line: [a, ...points, b] });
  }
  return routes;
}

/** Obstacles as sorted, merged intervals across the flow (6 px clearance on each side). */
function mergeIntervals(boxes: Box[]): Array<[number, number]> {
  const list = boxes.map((o): [number, number] => [o.y - 6, o.y + o.height + 6]).sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const iv of list) {
    const last = out[out.length - 1];
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else out.push([...iv]);
  }
  return out;
}

/** Whether y lies strictly inside one of the merged intervals. */
function isBlocked(list: Array<[number, number]>, y: number): boolean {
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (y <= list[mid][0]) hi = mid - 1;
    else if (y >= list[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * Crossings between orthogonal lines: a horizontal piece of one line passing through a vertical piece of another
 * (touching ends do not count). Used to pick the best of several orderings, like the sweeps of a layered layout.
 */
export function countCrossings(lines: Point[][]): number {
  type H = { y: number; x0: number; x1: number; line: number };
  type V = { x: number; y0: number; y1: number; line: number };
  const hs: H[] = [];
  const vs: V[] = [];
  lines.forEach((pts, line) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (Math.abs(a.y - b.y) < 0.5 && Math.abs(a.x - b.x) >= 0.5) {
        hs.push({ y: a.y, x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), line });
      } else if (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) >= 0.5) {
        vs.push({ x: a.x, y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y), line });
      }
    }
  });
  const crosses = (h: H, v: V) => v.x > h.x0 + 0.5 && v.x < h.x1 - 0.5 && h.y > v.y0 + 0.5 && h.y < v.y1 - 0.5;
  // Sweep along x: horizontal pieces are active between their ends, each vertical piece counts the active ones in its
  // range (Fenwick tree over the heights), O(n log n) instead of every pair
  const ys = [...new Set(hs.map((h) => h.y))].sort((a, b) => a - b);
  const tree = new Array<number>(ys.length + 1).fill(0);
  const update = (i: number, d: number) => { for (i += 1; i <= ys.length; i += i & -i) tree[i] += d; };
  const prefix = (i: number) => { let s = 0; for (i += 1; i > 0; i -= i & -i) s += tree[i]; return s; };
  const firstAbove = (y: number) => { let lo = 0; let hi = ys.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ys[m] > y) hi = m; else lo = m + 1; } return lo; };
  const lastBelow = (y: number) => { let lo = 0; let hi = ys.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ys[m] < y) lo = m + 1; else hi = m; } return lo - 1; };
  // order at the same x: remove (0), query (1), add (2) – the ends themselves do not count
  const events: Array<[number, number, number]> = [];
  hs.forEach((h, i) => {
    events.push([h.x0 + 0.5, 2, i], [h.x1 - 0.5, 0, i]);
  });
  vs.forEach((v, i) => events.push([v.x, 1, i]));
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const index = (y: number) => firstAbove(y - 1e-9);
  let n = 0;
  for (const [, kind, i] of events) {
    if (kind === 2) update(index(hs[i].y), 1);
    else if (kind === 0) update(index(hs[i].y), -1);
    else {
      const lo = firstAbove(vs[i].y0 + 0.5);
      const hi = lastBelow(vs[i].y1 - 0.5);
      if (hi >= lo) n += prefix(hi) - prefix(lo - 1);
    }
  }
  // A line does not cross itself: take those back out (few pieces per line)
  const byLine = new Map<number, { h: H[]; v: V[] }>();
  for (const h of hs) { const e = byLine.get(h.line) ?? { h: [], v: [] }; e.h.push(h); byLine.set(h.line, e); }
  for (const v of vs) { const e = byLine.get(v.line) ?? { h: [], v: [] }; e.v.push(v); byLine.set(v.line, e); }
  for (const { h, v } of byLine.values()) for (const a of h) for (const b of v) if (crosses(a, b)) n -= 1;
  return n;
}

export const lineLength = (pts: Point[]) =>
  pts.slice(1).reduce((s, p, i) => s + Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y), 0);
