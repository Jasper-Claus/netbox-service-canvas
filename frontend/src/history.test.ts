import { describe, expect, it } from 'vitest';
import { layoutSignature, reconcile, undoKey } from './history';
import type { CanvasNode } from './graph';

const node = (key: string, dbId: number | null, x = 0): CanvasNode => ({
  id: key, type: 'object', position: { x, y: 0 }, selected: true,
  data: { key, dbId, desc: null },
} as unknown as CanvasNode);

describe('undo history', () => {
  it('ignores database IDs and selection in the signature', () => {
    expect(layoutSignature([node('a', null)], {}, 10)).toBe(layoutSignature([{ ...node('a', 7), selected: false }], {}, 10));
    expect(layoutSignature([node('a', 1, 0)], {}, 10)).not.toBe(layoutSignature([node('a', 1, 50)], {}, 10));
    expect(layoutSignature([], {}, 10)).not.toBe(layoutSignature([], { 5: { points: [], step: 1 } }, 10));
  });

  it('gives a box removed since the last save no ID, so it is created again', () => {
    const saved = { nodes: { b: { key: 'b', dbId: 9 } }, groups: {}, notes: {} } as never;
    const [a, b] = reconcile([node('a', 4), node('b', null)], saved);
    expect(a.data).toMatchObject({ dbId: null });
    expect(b.data).toMatchObject({ dbId: 9 });
    expect(a.selected).toBe(false);
  });

  it('reads Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, not while typing', () => {
    const key = (k: string, extra: Partial<KeyboardEvent> = {}, tag = 'DIV') => undoKey({
      key: k, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: { tagName: tag, isContentEditable: false }, ...extra,
    } as unknown as KeyboardEvent);
    expect(key('z')).toBe('undo');
    expect(key('Z', { shiftKey: true })).toBe('redo');
    expect(key('y')).toBe('redo');
    expect(key('z', {}, 'INPUT')).toBeNull();
    expect(key('z', { ctrlKey: false })).toBeNull();
  });
});
