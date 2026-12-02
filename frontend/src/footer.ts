import type { Rect } from './ends';
import type { CanvasFooter } from './types';

/** Title block below the drawing; the same layout as the server-drawn picture (thumbnail.py). */
export const FOOTER_GAP = 24;
export const FOOTER_H = 48;
export const FOOTER_MIN_W = 560;

/** (field, label, share of the width); empty fields other than the title are left out. */
const CELLS: [keyof CanvasFooter, string, number][] = [
  ['title', 'Title', 3], ['site', 'Site', 2], ['address', 'Address', 3], ['author', 'Author', 2],
  ['revision', 'Revision', 1], ['date', 'Date', 1.4],
];

export interface FooterCell {
  label: string;
  value: string;
  share: number;
}

export function footerCells(footer: CanvasFooter): FooterCell[] {
  return CELLS
    .filter(([field]) => field === 'title' || !!footer[field])
    .map(([field, label, share]) => ({ label, value: footer[field] ?? '', share }));
}

/** Where the title block goes for a drawing with these bounds: along its bottom, at least FOOTER_MIN_W wide. */
export function footerRect(bounds: Rect): Rect {
  return { x: bounds.x, y: bounds.y + bounds.height + FOOTER_GAP, width: Math.max(bounds.width, FOOTER_MIN_W), height: FOOTER_H };
}

/** The drawing's bounds including its title block. */
export function withFooter(bounds: Rect, footer: CanvasFooter | null | undefined): Rect {
  if (!footer) return bounds;
  const f = footerRect(bounds);
  return { x: bounds.x, y: bounds.y, width: Math.max(bounds.width, f.width), height: f.y + f.height - bounds.y };
}

/** `bounds` grown to take in the given points (e.g. line bend points outside the boxes). */
export function includePoints(bounds: Rect, points: { x: number; y: number }[]): Rect {
  if (!points.length) return bounds;
  const minX = Math.min(bounds.x, ...points.map((p) => p.x));
  const minY = Math.min(bounds.y, ...points.map((p) => p.y));
  const maxX = Math.max(bounds.x + bounds.width, ...points.map((p) => p.x));
  const maxY = Math.max(bounds.y + bounds.height, ...points.map((p) => p.y));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
