import { describe, expect, it } from 'vitest';
import { alignRects, snapToGuides, type Rect } from './align';

const box = (id: string, x: number, y: number, width = 220, height = 64): Rect => ({ id, x, y, width, height });

describe('alignment guides', () => {
  it('snaps the left edge to another left edge and reports the guide', () => {
    const snap = snapToGuides(box('m', 105, 300), [box('a', 100, 0)]);
    expect(snap).toEqual({ x: 100, y: 300, vertical: 100, horizontal: null });
  });

  it('snaps centres and bottom edges, picking the closest candidate', () => {
    // a's vertical centre is at 32; m (height 40) centred there would start at 12
    const snap = snapToGuides(box('m', 500, 14, 220, 40), [box('a', 0, 0), box('b', 0, 200)]);
    expect(snap.y).toBe(12);
    expect(snap.horizontal).toBe(32);
    expect(snap.vertical).toBeNull();
  });

  it('leaves the node alone when nothing is close', () => {
    const snap = snapToGuides(box('m', 400, 400), [box('a', 0, 0)], 8);
    expect(snap).toEqual({ x: 400, y: 400, vertical: null, horizontal: null });
  });

  it('ignores the moving node itself', () => {
    expect(snapToGuides(box('m', 3, 3), [box('m', 0, 0)]).vertical).toBeNull();
  });
});

describe('align and distribute', () => {
  const rects = [box('a', 0, 0), box('b', 40, 100, 300), box('c', 10, 300)];

  it('aligns left, right and centre', () => {
    expect([...alignRects(rects, 'left')]).toEqual([['b', { x: 0, y: 100 }], ['c', { x: 0, y: 300 }]]);
    // right edge of the selection is b's (40 + 300 = 340)
    expect(alignRects(rects, 'right').get('a')).toEqual({ x: 120, y: 0 });
    expect(alignRects(rects, 'center').get('a')).toEqual({ x: 60, y: 0 });
  });

  it('aligns top, middle and bottom', () => {
    expect(alignRects(rects, 'top').get('c')).toEqual({ x: 10, y: 0 });
    expect(alignRects(rects, 'bottom').get('a')).toEqual({ x: 0, y: 300 });
    expect(alignRects(rects, 'middle').get('a')).toEqual({ x: 0, y: 150 });
  });

  it('distributes evenly between the outermost nodes', () => {
    const column = [box('a', 0, 0), box('b', 0, 50), box('c', 0, 400)];
    // span 0..464, heights 3*64 = 192, gap (464 - 192) / 2 = 136
    expect(alignRects(column, 'distribute-v').get('b')).toEqual({ x: 0, y: 200 });
    expect(alignRects(column.slice(0, 2), 'distribute-v').size).toBe(0);
  });
});
