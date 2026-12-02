/**
 * Lining nodes up: alignment guides while dragging (snap to the edges and centres of other nodes) and the align /
 * distribute actions for a selection. Pure functions in canvas (absolute) coordinates, covered by align.test.ts.
 */

export interface Rect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GuideSnap {
  x: number;
  y: number;
  /** x of a vertical guide line to draw, if the node snapped horizontally. */
  vertical: number | null;
  /** y of a horizontal guide line to draw, if the node snapped vertically. */
  horizontal: number | null;
}

/** Candidate positions along one axis: start edge, centre, end edge. */
function anchors(start: number, size: number): number[] {
  return [start, start + size / 2, start + size];
}

/**
 * Snap `moving` to the closest edge or centre of `others` within `threshold` pixels, separately on both axes.
 * Returns the (possibly) adjusted top-left position and the guide lines to show.
 */
export function snapToGuides(moving: Rect, others: Rect[], threshold = 8): GuideSnap {
  let bestX: { delta: number; line: number } | null = null;
  let bestY: { delta: number; line: number } | null = null;
  const mx = anchors(moving.x, moving.width);
  const my = anchors(moving.y, moving.height);
  for (const other of others) {
    if (other.id === moving.id) continue;
    for (const target of anchors(other.x, other.width)) {
      for (const own of mx) {
        const delta = target - own;
        if (Math.abs(delta) <= threshold && (!bestX || Math.abs(delta) < Math.abs(bestX.delta))) {
          bestX = { delta, line: target };
        }
      }
    }
    for (const target of anchors(other.y, other.height)) {
      for (const own of my) {
        const delta = target - own;
        if (Math.abs(delta) <= threshold && (!bestY || Math.abs(delta) < Math.abs(bestY.delta))) {
          bestY = { delta, line: target };
        }
      }
    }
  }
  return {
    x: moving.x + (bestX?.delta ?? 0),
    y: moving.y + (bestY?.delta ?? 0),
    vertical: bestX ? bestX.line : null,
    horizontal: bestY ? bestY.line : null,
  };
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'distribute-h' | 'distribute-v';

/**
 * New top-left positions for the selected rectangles. Align modes line all of them up with the outermost one
 * (left/right/top/bottom) or the centre of the selection; distribute spaces them evenly between the first and the
 * last (needs at least three). Rectangles that do not move are left out of the result.
 */
export function alignRects(rects: Rect[], mode: AlignMode): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (rects.length < 2) return result;
  const left = Math.min(...rects.map((r) => r.x));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const top = Math.min(...rects.map((r) => r.y));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  const set = (r: Rect, x: number, y: number) => {
    if (Math.abs(x - r.x) > 0.01 || Math.abs(y - r.y) > 0.01) result.set(r.id, { x, y });
  };

  if (mode === 'distribute-h' || mode === 'distribute-v') {
    if (rects.length < 3) return result;
    const horizontal = mode === 'distribute-h';
    const sorted = [...rects].sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
    const total = sorted.reduce((sum, r) => sum + (horizontal ? r.width : r.height), 0);
    const span = horizontal ? right - left : bottom - top;
    const gap = (span - total) / (sorted.length - 1);
    let pos = horizontal ? left : top;
    for (const r of sorted) {
      if (horizontal) set(r, pos, r.y);
      else set(r, r.x, pos);
      pos += (horizontal ? r.width : r.height) + gap;
    }
    return result;
  }

  for (const r of rects) {
    switch (mode) {
      case 'left': set(r, left, r.y); break;
      case 'right': set(r, right - r.width, r.y); break;
      case 'center': set(r, (left + right) / 2 - r.width / 2, r.y); break;
      case 'top': set(r, r.x, top); break;
      case 'bottom': set(r, r.x, bottom - r.height); break;
      case 'middle': set(r, r.x, (top + bottom) / 2 - r.height / 2); break;
    }
  }
  return result;
}
