import { describe, expect, it } from 'vitest';
import { defaultCorners, moveSegment, orthoCorners, roundedPath, segmentHandles, simplify, SNAP, snapSteps } from './ortho';
import type { Point } from './types';

const P = (x: number, y: number): Point => ({ x, y });
/** Every segment horizontal or vertical. */
const rightAngles = (pts: Point[]) => pts.slice(1).every((p, i) => p.x === pts[i].x || p.y === pts[i].y);
/** No two segments in a row in the same direction (no useless corners). */
const noUselessCorners = (pts: Point[]) => pts.slice(2).every((c, i) => {
  const a = pts[i];
  const b = pts[i + 1];
  return !((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y));
});

describe('right-angled lines', () => {
  it('simplifies repeated points and points on a straight run, keeping both ends', () => {
    expect(simplify([P(0, 0), P(0, 0), P(10, 0), P(20, 0), P(20, 10), P(20, 10)])).toEqual([P(0, 0), P(20, 0), P(20, 10)]);
    expect(simplify([P(0, 0), P(10, 0)])).toEqual([P(0, 0), P(10, 0)]);
  });

  it('routes without bend points out of the start side and into the end side', () => {
    expect(defaultCorners(P(0, 0), 'right', P(100, 50), 'left')).toEqual([P(0, 0), P(50, 0), P(50, 50), P(100, 50)]);
    expect(defaultCorners(P(0, 0), 'bottom-left', P(100, 80), 'top-left')).toEqual([P(0, 0), P(0, 40), P(100, 40), P(100, 80)]);
    expect(defaultCorners(P(0, 0), 'right', P(100, 80), 'top-left')).toEqual([P(0, 0), P(100, 0), P(100, 80)]);
  });

  it('keeps the shape when a box moves: only the corner next to it follows, no new steps', () => {
    // stored route: out right, down at x = 60, into the left side of the target
    const inner = [P(60, 0), P(60, 100)];
    // the source box moved down by 30: the first corner slides along the vertical segment
    const moved = orthoCorners(P(0, 30), 'right', inner, P(120, 100), 'left');
    expect(moved).toEqual([P(0, 30), P(60, 30), P(60, 100), P(120, 100)]);
    // a corner between two horizontal pieces: the segment moves with the box
    const track = [P(40, 0), P(40, 50), P(200, 50), P(200, 100)];
    const shifted = orthoCorners(P(0, 0), 'right', track, P(260, 140), 'left');
    expect(rightAngles(shifted)).toBe(true);
    expect(shifted.length).toBe(track.length + 2);
    expect(shifted[shifted.length - 2]).toEqual(P(200, 140));
  });

  it('moves a middle segment only across its direction, without adding corners', () => {
    const corners = [P(0, 0), P(60, 0), P(60, 100), P(120, 100)];
    // the vertical segment to x = 90 (the drag also moved in y: ignored)
    expect(moveSegment(corners, 1, P(90, 37))).toEqual([P(0, 0), P(90, 0), P(90, 100), P(120, 100)]);
    // moved onto the end: the line becomes shorter, corners that are no longer corners disappear
    const flat = [P(0, 0), P(40, 0), P(40, 50), P(80, 50), P(80, 0), P(120, 0)];
    expect(moveSegment(flat, 2, P(60, 0))).toEqual([P(0, 0), P(120, 0)]);
  });

  it('keeps the ends at the boxes when a segment touching one is moved: a short stub stays', () => {
    const corners = [P(0, 0), P(100, 0), P(100, 80)];
    const moved = moveSegment(corners, 0, P(50, -40));
    expect(moved[0]).toEqual(P(0, 0));
    expect(moved[moved.length - 1]).toEqual(P(100, 80));
    expect(moved).toEqual([P(0, 0), P(20, 0), P(20, -40), P(100, -40), P(100, 80)]);
    // a straight line between two boxes gets a detour with stubs at both ends
    const straight = moveSegment([P(0, 0), P(200, 0)], 0, P(100, 60));
    expect(straight).toEqual([P(0, 0), P(20, 0), P(20, 60), P(180, 60), P(180, 0), P(200, 0)]);
  });

  it('always yields right angles without useless corners, whatever is dragged where', () => {
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 300; t++) {
      let corners = defaultCorners(P(0, 0), 'right', P(Math.round(rnd() * 400) + 50, Math.round(rnd() * 400) - 200), 'left');
      for (let k = 0; k < 6; k++) {
        const handles = segmentHandles(corners, 0);
        if (!handles.length) break;
        const h = handles[Math.floor(rnd() * handles.length)];
        corners = moveSegment(corners, h.index, P(Math.round(rnd() * 600) - 100, Math.round(rnd() * 600) - 300));
        expect(rightAngles(corners)).toBe(true);
        expect(noUselessCorners(corners)).toBe(true);
        expect(corners[0]).toEqual(P(0, 0));
      }
    }
  });

  it('snaps two parallel pieces a few pixels apart onto one level (no tiny steps)', () => {
    // the reported case: out of the box, a 6 px step, then the long run to the target
    const line = [P(0, 0), P(0, 62), P(50, 62), P(50, 68), P(490, 68), P(490, 0)];
    expect(snapSteps(line)).toEqual([P(0, 0), P(0, 62), P(490, 62), P(490, 0)]);
    // the piece touching a box stays, the other one follows
    expect(snapSteps([P(0, 0), P(40, 0), P(40, 6), P(100, 6), P(100, 50)])).toEqual([P(0, 0), P(100, 0), P(100, 50)]);
    expect(snapSteps([P(0, 0), P(0, 40), P(30, 40), P(30, 46), P(100, 46)])).toEqual([P(0, 0), P(0, 46), P(100, 46)]);
    // real steps stay
    const step = [P(0, 0), P(50, 0), P(50, 40), P(100, 40)];
    expect(snapSteps(step)).toEqual(step);
    // dragging a piece close to its neighbour's level snaps onto it
    expect(moveSegment([P(0, 0), P(40, 0), P(40, 50), P(100, 50), P(100, 100), P(160, 100)], 2, P(70, 96))).toEqual(
      [P(0, 0), P(40, 0), P(40, 100), P(160, 100)],
    );
  });

  it('offers a handle on every segment long enough to grab', () => {
    const hs = segmentHandles([P(0, 0), P(60, 0), P(60, 100), P(70, 100)]);
    expect(hs.map((h) => [h.index, h.horizontal])).toEqual([[0, true], [1, false]]);
    expect(hs[1].at).toEqual(P(60, 50));
  });

  it('draws rounded corners', () => {
    expect(roundedPath([P(0, 0), P(50, 0), P(50, 50)])).toBe('M 0,0 L 44,0 Q 50,0 50,6 L 50,50');
  });
});

describe('ends sliding along their box', () => {
  it('straightens a tiny step between two boxes by moving one end along its side', () => {
    const source = { x: 0, y: 200, width: 100, height: 48 }; // right side centre: (100, 224)
    const target = { x: 300, y: 194, width: 100, height: 48 }; // left side centre: (300, 218)
    const line = defaultCorners(P(100, 224), 'right', P(300, 218), 'left');
    expect(line).toHaveLength(4);
    expect(snapSteps(line, SNAP, { source, target })).toEqual([P(100, 218), P(300, 218)]);
  });

  it('keeps the step when the end would leave its box', () => {
    const source = { x: 0, y: 220, width: 100, height: 8 };
    const target = { x: 300, y: 214, width: 100, height: 8 };
    const line = defaultCorners(P(100, 224), 'right', P(300, 218), 'left');
    expect(snapSteps(line, SNAP, { source, target })).toHaveLength(4);
  });
});
