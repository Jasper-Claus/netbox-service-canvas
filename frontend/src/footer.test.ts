import { describe, expect, it } from 'vitest';
import { FOOTER_GAP, FOOTER_H, FOOTER_MIN_W, footerCells, footerRect, includePoints, withFooter } from './footer';

const footer = { title: 'Spok', revision: '1.2', date: '2026-12-01', site: '', address: '', author: 'NetComm' };

describe('footer', () => {
  it('leaves out empty cells but always keeps the title', () => {
    expect(footerCells(footer).map((c) => c.label)).toEqual(['Title', 'Author', 'Revision', 'Date']);
    expect(footerCells({ ...footer, title: '', revision: '', date: '', author: '' }).map((c) => c.label))
      .toEqual(['Title']);
  });

  it('sits below the drawing, at least the minimum width', () => {
    expect(footerRect({ x: 10, y: 20, width: 300, height: 100 }))
      .toEqual({ x: 10, y: 120 + FOOTER_GAP, width: FOOTER_MIN_W, height: FOOTER_H });
    expect(footerRect({ x: 0, y: 0, width: 900, height: 100 }).width).toBe(900);
  });

  it('grows the export bounds only when there is a footer', () => {
    const b = { x: 0, y: 0, width: 300, height: 100 };
    expect(withFooter(b, null)).toBe(b);
    expect(withFooter(b, footer)).toEqual({ x: 0, y: 0, width: FOOTER_MIN_W, height: 100 + FOOTER_GAP + FOOTER_H });
  });

  it('takes in bend points outside the boxes', () => {
    const b = { x: 0, y: 0, width: 100, height: 100 };
    expect(includePoints(b, [])).toBe(b);
    expect(includePoints(b, [{ x: -20, y: 250 }])).toEqual({ x: -20, y: 0, width: 120, height: 250 });
  });
});
