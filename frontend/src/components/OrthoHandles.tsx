import { EdgeLabelRenderer, useReactFlow, useStore } from '@xyflow/react';
import { useCallback, type PointerEvent as ReactPointerEvent } from 'react';
import { useEditor } from '../context';
import type { Side } from '../ends';
import { t } from '../i18n';
import { moveSegment, segmentHandles } from '../ortho';
import type { Point } from '../types';

const round = (p: Point): Point => ({ x: Math.round(p.x / 5) * 5, y: Math.round(p.y / 5) * 5 });

interface Props {
  /** All corners of the drawn line, from the start at the source box to the end at the target box. */
  corners: Point[];
  /** Key of the line in Canvas.edge_styles. */
  styleKey: number | string;
  /** Sides the line currently leaves and enters: fixed on the first move, so the ends do not jump. */
  from: Side;
  to: Side;
}

/**
 * Handles in the middle of every segment of a right-angled line (as in draw.io): drag a horizontal segment up or
 * down, a vertical one left or right; double-click to let the line route itself again.
 */
export function OrthoHandles({ corners, styleKey, from, to }: Props) {
  const { setEdgeStyle } = useEditor();
  const { screenToFlowPosition } = useReactFlow();
  const zoom = useStore((s) => s.transform[2]);
  const scale = 1 / (zoom || 1);

  const start = useCallback((event: ReactPointerEvent, index: number) => {
    event.stopPropagation();
    event.preventDefault();
    const base = corners;
    const move = (e: PointerEvent) => {
      const next = moveSegment(base, index, round(screenToFlowPosition({ x: e.clientX, y: e.clientY })));
      setEdgeStyle(styleKey, { points: next.slice(1, -1), from, to });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [corners, from, to, screenToFlowPosition, setEdgeStyle, styleKey]);

  return (
    <EdgeLabelRenderer>
      {segmentHandles(corners, 16 * scale).map((h) => (
        <div
          key={`seg-${h.index}`}
          className={`nsc-edge-segment nodrag nopan ${h.horizontal ? 'horizontal' : 'vertical'}`}
          style={{ transform: `translate(${h.at.x}px, ${h.at.y}px) scale(${scale}) translate(-50%, -50%)` }}
          title={t(h.horizontal
            ? 'Drag to move this piece up or down; double-click to reset the line'
            : 'Drag to move this piece left or right; double-click to reset the line')}
          onPointerDown={(e) => start(e, h.index)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setEdgeStyle(styleKey, { points: [], from: undefined, to: undefined });
          }}
        />
      ))}
    </EdgeLabelRenderer>
  );
}
