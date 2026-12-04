import { describe, expect, it } from 'vitest';
import { anchorPoint, baseSide, facingSide, labelFraction, lanes, lineEnds, SIDES } from './ends';

const box = (x: number, y: number) => ({ x, y, width: 100, height: 50 });

describe('line ends', () => {
  it('uses the side facing the other box', () => {
    expect(facingSide(box(0, 0), { x: 300, y: 25 })).toBe('right');
    expect(facingSide(box(0, 0), { x: -300, y: 25 })).toBe('left');
    expect(facingSide(box(0, 0), { x: 60, y: 400 })).toBe('bottom-right');
    expect(facingSide(box(0, 0), { x: 40, y: -400 })).toBe('top-left');
  });

  it('target to the left: leaves on the left and enters on the right (no line across the boxes)', () => {
    const ends = lineEnds(box(400, 0), box(0, 0));
    expect(ends.sourceSide).toBe('left');
    expect(ends.targetSide).toBe('right');
    expect(ends.source).toEqual({ x: 400, y: 25 });
    expect(ends.target).toEqual({ x: 100, y: 25 });
  });

  it('honours a chosen side and keeps shifts on the box', () => {
    expect(lineEnds(box(0, 0), box(400, 0), [], 'bottom-left', 'top-right').source).toEqual({ x: 25, y: 50 });
    expect(lineEnds(box(0, 0), box(400, 0), [], 'bottom-left', 'top-right').target).toEqual({ x: 475, y: 0 });
    // Older stored values: middle of the edge
    expect(lineEnds(box(0, 0), box(400, 0), [], 'bottom', 'top').source).toEqual({ x: 50, y: 50 });
    expect(anchorPoint(box(0, 0), 'left', 999)).toEqual({ x: 0, y: 44 });
  });

  it('offers six points: two on top and bottom, one on left and right', () => {
    const b = box(0, 0);
    expect(SIDES.map((side) => anchorPoint(b, side))).toEqual([
      { x: 25, y: 0 }, { x: 75, y: 0 }, { x: 100, y: 25 }, { x: 75, y: 50 }, { x: 25, y: 50 }, { x: 0, y: 25 },
    ]);
    expect(baseSide('top-right')).toBe('top');
    expect(baseSide('left')).toBe('left');
  });

  it('puts lines between the same two boxes in separate lanes, whatever their direction', () => {
    const l = lanes([
      { id: 'a', source: 'x', target: 'y' }, { id: 'b', source: 'y', target: 'x' }, { id: 'c', source: 'x', target: 'z' },
    ]);
    expect([l.get('a'), l.get('b'), l.get('c')]).toEqual([-0.5, 0.5, 0]);
  });

  it('spreads labels of parallel lines, counting from the same end for both directions', () => {
    expect(labelFraction(0, 'x', 'y')).toBe(0.5);
    expect(labelFraction(-0.5, 'x', 'y')).toBeCloseTo(0.35);
    expect(labelFraction(0.5, 'y', 'x')).toBeCloseTo(0.35); // 35 % from y = 65 % from x: no overlap
  });
});
