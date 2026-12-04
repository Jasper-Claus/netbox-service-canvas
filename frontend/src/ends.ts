import type { Point } from './types';

/**
 * Point of a box where a connection line starts or ends: six points, two on the top and bottom edge (at a quarter and
 * three quarters of the width) and one in the middle of the left and right edge. "top"/"bottom" (middle of the edge)
 * are older stored values and still drawn.
 */
export type Side =
  | 'top-left' | 'top-right' | 'right' | 'bottom-right' | 'bottom-left' | 'left'
  | 'top' | 'bottom';

/** The six points a line can attach to, clockwise from the top left. */
export const SIDES: Side[] = ['top-left', 'top-right', 'right', 'bottom-right', 'bottom-left', 'left'];

/** Edge of the box a point sits on (for the direction a curve leaves or enters the box). */
export function baseSide(side: Side): 'top' | 'right' | 'bottom' | 'left' {
  if (side.startsWith('top')) return 'top';
  if (side.startsWith('bottom')) return 'bottom';
  return side as 'left' | 'right';
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Distance between parallel lines joining the same two boxes. */
export const LANE_GAP = 16;

const center = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/**
 * The point of `rect` that faces `toward`: the edge facing it (relative to the box's own proportions, so wide boxes
 * prefer left/right less), on the top and bottom edge the one of its two points on the side of `toward`.
 */
export function facingSide(rect: Rect, toward: Point): Side {
  const c = center(rect);
  const dx = (toward.x - c.x) / Math.max(rect.width, 1);
  const dy = (toward.y - c.y) / Math.max(rect.height, 1);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  const half = toward.x < c.x ? 'left' : 'right';
  return dy >= 0 ? `bottom-${half}` : `top-${half}`;
}

/** Where along the width a point on the top or bottom edge sits. */
const ALONG: Record<string, number> = { left: 0.25, right: 0.75 };

/** A point of the box, moved `shift` px along its edge (clamped to stay on the box). */
export function anchorPoint(rect: Rect, side: Side, shift = 0): Point {
  const edge = baseSide(side);
  if (edge === 'top' || edge === 'bottom') {
    const f = ALONG[side.split('-')[1]] ?? 0.5;
    const x = Math.max(rect.x + 6, Math.min(rect.x + rect.width - 6, rect.x + rect.width * f + shift));
    return { x, y: edge === 'top' ? rect.y : rect.y + rect.height };
  }
  const sy = Math.max(-rect.height / 2 + 6, Math.min(rect.height / 2 - 6, shift));
  return { x: edge === 'left' ? rect.x : rect.x + rect.width, y: rect.y + rect.height / 2 + sy };
}

export interface LineEnds {
  source: Point;
  sourceSide: Side;
  target: Point;
  targetSide: Side;
}

/**
 * Where a line between two boxes starts and ends. Without a chosen side each end uses the side facing the other box
 * (or the nearest bend point). `lane` separates several lines between the same two boxes (…, -0.5, 0.5, …).
 */
export function lineEnds(
  source: Rect, target: Rect, points: Point[] = [], from?: Side, to?: Side, lane = 0,
): LineEnds {
  const sourceSide = from ?? facingSide(source, points[0] ?? center(target));
  const targetSide = to ?? facingSide(target, points[points.length - 1] ?? center(source));
  const shift = lane * LANE_GAP;
  return {
    source: anchorPoint(source, sourceSide, shift),
    sourceSide,
    target: anchorPoint(target, targetSide, shift),
    targetSide,
  };
}

/**
 * Where along its own line (0 = source, 1 = target) the label of a line in `lane` sits, so that labels of parallel
 * lines do not cover each other. Lines running the other way count from the other end.
 */
export function labelFraction(lane: number, source: string, target: string): number {
  if (!lane) return 0.5;
  const forward = [source, target].sort()[0] === source;
  return Math.min(0.85, Math.max(0.15, 0.5 + lane * 0.3 * (forward ? 1 : -1)));
}

/** Lane of each connection among the connections joining the same two boxes (either direction). */
export function lanes<T extends { id: string; source: string; target: string }>(items: T[]): Map<string, number> {
  const byPair = new Map<string, string[]>();
  for (const item of items) {
    const pair = [item.source, item.target].sort().join('|');
    byPair.set(pair, [...(byPair.get(pair) ?? []), item.id]);
  }
  const result = new Map<string, number>();
  for (const ids of byPair.values()) {
    ids.forEach((id, i) => result.set(id, ids.length > 1 ? i - (ids.length - 1) / 2 : 0));
  }
  return result;
}
