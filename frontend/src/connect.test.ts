import { describe, expect, it } from 'vitest';
import { dropTarget, endsForLine, sideOfHandle } from './connect';
import { SIDES } from './ends';

describe('drawing a line', () => {
  it('reads the attachment point from the handle id', () => {
    for (const side of SIDES) expect(sideOfHandle(side)).toBe(side);
    expect(sideOfHandle(null)).toBeUndefined();
    expect(sideOfHandle('other')).toBeUndefined();
  });

  it('connects to a box the line was dropped on, with a free end', () => {
    expect(dropTarget('b', null)).toEqual({ key: 'b' });
  });

  it('keeps the dot the line was dropped on or snapped to', () => {
    expect(dropTarget('b', { nodeId: 'b', id: 'top-left' })).toEqual({ key: 'b', to: 'top-left' });
    expect(dropTarget(null, { nodeId: 'b', id: 'left' })).toEqual({ key: 'b', to: 'left' });
  });

  it('prefers the box under the pointer to a dot of its neighbour', () => {
    expect(dropTarget('b', { nodeId: 'c', id: 'left' })).toEqual({ key: 'b' });
  });

  it('is nothing on the empty canvas', () => {
    expect(dropTarget(null, null)).toBeNull();
  });

  it('turns the ends around for a line stored the other way round', () => {
    const ends = { from: 'right', to: 'top-left' } as const;
    expect(endsForLine('a', { source: 'a' }, ends)).toEqual(ends);
    expect(endsForLine('a', { source: 'b' }, ends)).toEqual({ from: 'top-left', to: 'right' });
  });
});
