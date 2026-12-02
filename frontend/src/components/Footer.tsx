import { ViewportPortal } from '@xyflow/react';
import { footerCells, footerRect } from '../footer';
import { t } from '../i18n';
import type { Rect } from '../ends';
import type { CanvasFooter } from '../types';

/** The title block, drawn in flow coordinates below the drawing (so it moves, zooms and exports with it). */
export function Footer({ footer, bounds }: { footer: CanvasFooter; bounds: Rect }) {
  const rect = footerRect(bounds);
  const cells = footerCells(footer);
  return (
    <ViewportPortal>
      <div
        className="nsc-footer"
        style={{
          transform: `translate(${rect.x}px, ${rect.y}px)`, width: rect.width, height: rect.height,
          gridTemplateColumns: cells.map((c) => `${c.share}fr`).join(' '),
        }}
      >
        {cells.map((c, i) => (
          <div key={c.label} className={`nsc-footer-cell${i === 0 ? ' nsc-footer-title' : ''}`}>
            <span className="nsc-footer-label">{t(c.label)}</span>
            <span className="nsc-footer-value" title={c.value}>{c.value}</span>
          </div>
        ))}
      </div>
    </ViewportPortal>
  );
}
