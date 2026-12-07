import { baseSide, type Rect, type Side } from './ends';
import type { Point } from './types';

/**
 * Right-angled lines that stay tidy while they are edited, like the orthogonal edges of draw.io:
 *
 * - The stored bend points are the corners of the line. When a box moves, only the corner next to it follows, so the
 *   line keeps its shape instead of growing steps.
 * - Editing moves whole segments: a horizontal segment only up or down, a vertical one only left or right. The
 *   neighbouring segments grow or shrink, nothing else changes. Corners that are no longer corners disappear.
 */

const EPS = 0.01;
const same = (a: number, b: number) => Math.abs(a - b) < EPS;
const isHorizontalSide = (s: Side) => {
  const b = baseSide(s);
  return b === 'left' || b === 'right';
};

/** Without repeated points and without points in the middle of a straight run (first and last point stay). */
export function simplify(points: Point[]): Point[] {
  let list: Point[] = [];
  for (const p of points) {
    const last = list[list.length - 1];
    if (last && same(last.x, p.x) && same(last.y, p.y)) continue;
    list.push({ x: p.x, y: p.y });
  }
  for (let changed = true; changed && list.length > 2;) {
    changed = false;
    const next: Point[] = [list[0]];
    for (let i = 1; i < list.length - 1; i++) {
      const a = next[next.length - 1];
      const b = list[i];
      const c = list[i + 1];
      if ((same(a.x, b.x) && same(b.x, c.x)) || (same(a.y, b.y) && same(b.y, c.y))) {
        changed = true;
        continue;
      }
      next.push(b);
    }
    next.push(list[list.length - 1]);
    list = next;
  }
  return list;
}

/** Two parallel pieces of a line closer than this snap onto one level (no tiny steps). */
export const SNAP = 10;

/** Boxes at the two ends of a line: an end may slide along the side of its box to straighten a tiny step. */
export interface EndBoxes {
  source: Rect;
  target: Rect;
}

/** Whether `v` lies on the side of `box` along `key` ('y' for a left/right side, 'x' for top/bottom), inset a little. */
function onSide(box: Rect, key: 'x' | 'y', v: number): boolean {
  const inset = 4;
  return key === 'y'
    ? v >= box.y + inset && v <= box.y + box.height - inset
    : v >= box.x + inset && v <= box.x + box.width - inset;
}

/**
 * Removes tiny steps: a short piece between two parallel pieces is closed by moving one of them onto the level of the
 * other. A piece touching a box stays where it is (the end is fixed), the other one follows. When both touch a box,
 * one end slides along the side of its box instead (only with `boxes`, and only while it stays on the box).
 */
export function snapSteps(points: Point[], tolerance = SNAP, boxes?: EndBoxes): Point[] {
  let pts = simplify(points);
  for (let guard = 0; guard < pts.length * 2; guard++) {
    const n = pts.length - 1;
    let fixed = false;
    for (let i = 1; i + 1 <= n - 1 && !fixed; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const vertical = same(a.x, b.x);
      const len = vertical ? Math.abs(a.y - b.y) : Math.abs(a.x - b.x);
      if (len >= tolerance || len < EPS) continue;
      // pieces before (pts[i-1]..a) and after (b..pts[i+2]) are parallel to each other, across this short piece
      const key = vertical ? 'y' : 'x';
      const firstAtBox = i - 1 === 0;
      const lastAtBox = i + 2 === n;
      const next = pts.map((p) => ({ ...p }));
      if (firstAtBox && lastAtBox) {
        if (boxes && onSide(boxes.source, key, b[key])) {
          next[0][key] = b[key];
          next[1][key] = b[key];
        } else if (boxes && onSide(boxes.target, key, a[key])) {
          next[n - 1][key] = a[key];
          next[n][key] = a[key];
        } else continue;
      } else if (lastAtBox) {
        // the piece after touches the end box: the piece before moves onto its level
        next[i - 1][key] = b[key];
        next[i][key] = b[key];
      } else {
        next[i + 1][key] = a[key];
        next[i + 2][key] = a[key];
      }
      pts = simplify(next);
      fixed = true;
    }
    if (!fixed) break;
  }
  return pts;
}

/** Corners between two points that are not on one horizontal or vertical line (horizontal first, in the middle). */
function orthogonalize(points: Point[], horizontalFirst: boolean): Point[] {
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = out[out.length - 1];
    const b = points[i];
    if (!same(a.x, b.x) && !same(a.y, b.y)) {
      if (horizontalFirst) {
        const mx = (a.x + b.x) / 2;
        out.push({ x: mx, y: a.y }, { x: mx, y: b.y });
      } else {
        const my = (a.y + b.y) / 2;
        out.push({ x: a.x, y: my }, { x: b.x, y: my });
      }
    }
    out.push(b);
  }
  return out;
}

/** Default route without bend points: out of the start side, into the end side. */
export function defaultCorners(start: Point, startSide: Side, end: Point, endSide: Side): Point[] {
  const hs = isHorizontalSide(startSide);
  const he = isHorizontalSide(endSide);
  if (hs && he) {
    const mx = (start.x + end.x) / 2;
    return simplify([start, { x: mx, y: start.y }, { x: mx, y: end.y }, end]);
  }
  if (!hs && !he) {
    const my = (start.y + end.y) / 2;
    return simplify([start, { x: start.x, y: my }, { x: end.x, y: my }, end]);
  }
  return simplify(hs ? [start, { x: end.x, y: start.y }, end] : [start, { x: start.x, y: end.y }, end]);
}

/**
 * Makes the first corner meet `end` (the start or end point of the line) with a straight piece in the direction of its
 * side: the corner slides along its own segment, or the whole segment moves when that is the only way.
 */
function fitEnd(pts: Point[], horizontal: boolean) {
  const end = pts[0];
  const c1 = pts[1];
  const c2 = pts.length > 3 ? pts[2] : null; // the far end itself must not move
  if (horizontal ? same(c1.y, end.y) : same(c1.x, end.x)) return;
  if (horizontal) {
    if (c2 && same(c1.y, c2.y)) c2.y = end.y;
    c1.y = end.y;
  } else {
    if (c2 && same(c1.x, c2.x)) c2.x = end.x;
    c1.x = end.x;
  }
}

/**
 * All corners of a right-angled line from `start` to `end` through the stored corner points `inner`, with the ends
 * fitted to the sides the line leaves and enters (so moving a box does not add steps).
 */
export function orthoCorners(
  start: Point, startSide: Side, inner: Point[], end: Point, endSide: Side, boxes?: EndBoxes,
): Point[] {
  if (!inner.length) return snapSteps(defaultCorners(start, startSide, end, endSide), SNAP, boxes);
  const pts = [start, ...inner.map((p) => ({ ...p })), end];
  fitEnd(pts, isHorizontalSide(startSide));
  pts.reverse();
  fitEnd(pts, isHorizontalSide(endSide));
  pts.reverse();
  return snapSteps(orthogonalize(pts, isHorizontalSide(startSide)), SNAP, boxes);
}

export interface SegmentHandle {
  /** Index of the segment (from corner `index` to corner `index + 1`). */
  index: number;
  at: Point;
  horizontal: boolean;
}

/** One handle in the middle of every segment long enough to grab. */
export function segmentHandles(corners: Point[], minLength = 16): SegmentHandle[] {
  const out: SegmentHandle[] = [];
  for (let i = 0; i + 1 < corners.length; i++) {
    const a = corners[i];
    const b = corners[i + 1];
    const horizontal = same(a.y, b.y);
    if (!horizontal && !same(a.x, b.x)) continue;
    if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < minLength) continue;
    out.push({ index: i, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, horizontal });
  }
  return out;
}

/** Length of the short piece that stays at a box when a segment touching it is moved away. */
const STUB = 20;

/**
 * Moves segment `index` of `corners` across its direction to `to` (a horizontal segment to `to.y`, a vertical one to
 * `to.x`). The first and last point (the ends at the boxes) never move: a segment touching one keeps a short stub
 * there and gets a new corner. Returns all corners, simplified.
 */
export function moveSegment(corners: Point[], index: number, to: Point): Point[] {
  const n = corners.length - 1;
  if (index < 0 || index >= n) return corners;
  const a = corners[index];
  const b = corners[index + 1];
  const horizontal = same(a.y, b.y);
  if (!horizontal && !same(a.x, b.x)) return corners;
  const set = (p: Point): Point => (horizontal ? { x: p.x, y: to.y } : { x: to.x, y: p.y });
  const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const atStart = index === 0;
  const atEnd = index + 1 === n;
  const stub = Math.min(STUB, len / (atStart && atEnd ? 4 : 2));
  /** Point `d` along the segment from p toward q. */
  const along = (p: Point, q: Point, d: number): Point => (horizontal
    ? { x: p.x + Math.sign(q.x - p.x) * d, y: p.y }
    : { x: p.x, y: p.y + Math.sign(q.y - p.y) * d });
  const middle: Point[] = [];
  if (atStart) {
    const s = along(a, b, stub);
    middle.push(s, set(s));
  } else {
    middle.push(set(a));
  }
  if (atEnd) {
    const s = along(b, a, stub);
    middle.push(set(s), s);
  } else {
    middle.push(set(b));
  }
  const before = corners.slice(0, atStart ? 1 : index);
  const after = corners.slice(atEnd ? n : index + 2);
  return snapSteps([...before, ...middle, ...after]);
}

/** SVG path through the corners, with rounded corners of radius r (as React Flow draws step lines). */
export function roundedPath(corners: Point[], r = 6): string {
  if (corners.length < 2) return '';
  let d = `M ${corners[0].x},${corners[0].y}`;
  for (let i = 1; i < corners.length - 1; i++) {
    const p = corners[i - 1];
    const c = corners[i];
    const q = corners[i + 1];
    const r1 = Math.min(r, Math.hypot(c.x - p.x, c.y - p.y) / 2, Math.hypot(q.x - c.x, q.y - c.y) / 2);
    const towards = (from: Point, toward: Point, dist: number) => {
      const len = Math.hypot(toward.x - from.x, toward.y - from.y) || 1;
      return { x: from.x + ((toward.x - from.x) * dist) / len, y: from.y + ((toward.y - from.y) * dist) / len };
    };
    const s = towards(c, p, r1);
    const e = towards(c, q, r1);
    d += ` L ${s.x},${s.y} Q ${c.x},${c.y} ${e.x},${e.y}`;
  }
  const last = corners[corners.length - 1];
  return `${d} L ${last.x},${last.y}`;
}

/** Corners of an SVG path made of straight pieces (React Flow's step path drawn with border radius 0). */
export function cornersFromPath(path: string): Point[] {
  const n = (path.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []).map(Number);
  const pts: Point[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) pts.push({ x: n[i], y: n[i + 1] });
  return simplify(pts);
}
