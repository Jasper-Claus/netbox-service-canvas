import type { Point } from './types';

/** Side of a box where a connection line starts or ends. */
export type Side = 'top' | 'right' | 'bottom' | 'left';

export const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Distance between parallel lines joining the same two boxes. */
export const LANE_GAP = 16;

const center = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** The side of `rect` that faces `toward` (relative to the box's own proportions, so wide boxes prefer left/right less). */
export function facingSide(rect: Rect, toward: Point): Side {
  const c = center(rect);
  const dx = (toward.x - c.x) / Math.max(rect.width, 1);
  const dy = (toward.y - c.y) / Math.max(rect.height, 1);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
}

/** Middle of a side, moved `shift` px along it (clamped to stay on the box). */
export function anchorPoint(rect: Rect, side: Side, shift = 0): Point {
  const sx = Math.max(-rect.width / 2 + 6, Math.min(rect.width / 2 - 6, shift));
  const sy = Math.max(-rect.height / 2 + 6, Math.min(rect.height / 2 - 6, shift));
  switch (side) {
    case 'top': return { x: rect.x + rect.width / 2 + sx, y: rect.y };
    case 'bottom': return { x: rect.x + rect.width / 2 + sx, y: rect.y + rect.height };
    case 'left': return { x: rect.x, y: rect.y + rect.height / 2 + sy };
    default: return { x: rect.x + rect.width, y: rect.y + rect.height / 2 + sy };
  }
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
