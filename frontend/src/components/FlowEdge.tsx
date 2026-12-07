import {
  BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, Position, useInternalNode, useReactFlow, useStore,
  type Edge, type EdgeProps, type InternalNode,
} from '@xyflow/react';
import { memo, useCallback, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useEditor } from '../context';
import { anchorPoint, baseSide, labelFraction, lineEnds, SIDES, type Rect, type Side } from '../ends';
import type { FlowEdgeData } from '../graph';
import { t } from '../i18n';
import type { LineShape, Point } from '../types';

/** Connection lines and lines to a linked canvas share the drawing and the bend-point editing. */
type FlowEdgeType = Edge<Extract<FlowEdgeData, { kind: 'flow' | 'portal' }>, 'flow' | 'portal'>;

/**
 * Smooth path through all points (Catmull-Rom spline converted to cubic Bézier segments). With only start and end it
 * is a straight line.
 */
export function smoothPath(points: Point[]): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x},${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
  }
  return d;
}

/** The point at fraction `f` (0..1) of the length of a polyline. */
export function pointAlong(points: Point[], f: number): Point {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let rest = lengths.reduce((a, b) => a + b, 0) * f;
  for (let i = 0; i < lengths.length; i++) {
    if (rest <= lengths[i] && lengths[i] > 0) {
      const g = rest / lengths[i];
      return { x: points[i].x + (points[i + 1].x - points[i].x) * g, y: points[i].y + (points[i + 1].y - points[i].y) * g };
    }
    rest -= lengths[i];
  }
  return points[Math.floor(points.length / 2)];
}

/** The point halfway along a polyline (used to place the label). */
export function halfway(points: Point[]): Point {
  return pointAlong(points, 0.5);
}

/** Straight segments through all points. */
export function polylinePath(points: Point[]): string {
  if (points.length < 2) return '';
  return `M ${points[0].x},${points[0].y}` + points.slice(1).map((p) => ` L ${p.x},${p.y}`).join('');
}

/**
 * Corner points of an orthogonal ("step") line through all points: between two points that are neither on one
 * horizontal nor on one vertical line, the line goes horizontally to the middle, vertically, then horizontally on.
 */
export function stepPoints(points: Point[]): Point[] {
  if (points.length < 2) return [...points];
  const result: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.x !== b.x && a.y !== b.y) {
      const mx = (a.x + b.x) / 2;
      result.push({ x: mx, y: a.y }, { x: mx, y: b.y });
    }
    result.push(b);
  }
  return result;
}

export interface LineGeometry {
  path: string;
  label: Point;
  /** Polyline along the drawn line (empty for curves), used to place the "add point" handles. */
  guide: Point[];
}

/**
 * Path of a connection line through its bend points. Without bend points, curved and step lines use React Flow's
 * own path functions (which respect the side of the handles); `fallback` is that pre-computed result.
 */
export function lineGeometry(
  shape: LineShape,
  all: Point[],
  hasPoints: boolean,
  fallback: { curved: [string, number, number]; step: [string, number, number] },
): LineGeometry {
  if (shape === 'straight') {
    return { path: polylinePath(all), label: halfway(all), guide: all };
  }
  if (shape === 'step') {
    if (!hasPoints) {
      const [path, x, y] = fallback.step;
      return { path, label: { x, y }, guide: stepPoints(all) };
    }
    const corners = stepPoints(all);
    return { path: polylinePath(corners), label: halfway(corners), guide: corners };
  }
  if (!hasPoints) {
    const [path, x, y] = fallback.curved;
    return { path, label: { x, y }, guide: [] };
  }
  return { path: smoothPath(all), label: halfway(all), guide: [] };
}

/** Point at parameter t of a cubic Bézier path "M x,y C x,y x,y x,y" (as built by getBezierPath). */
export function bezierPoint(path: string, t: number): Point | null {
  const n = (path.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []).map(Number);
  if (n.length < 8) return null;
  const [x0, y0, x1, y1, x2, y2, x3, y3] = n;
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return { x: a * x0 + b * x1 + c * x2 + d * x3, y: a * y0 + b * y1 + c * y2 + d * y3 };
}

/** Where a new bend point can be dragged out of the line. */
export interface AddHandle {
  /** Index at which the new point is inserted into the bend points. */
  index: number;
  at: Point;
}

/**
 * Positions of the "add point" handles: on a line without bend points at a quarter and three quarters of the curve
 * (the label sits in the middle), otherwise in the middle of each segment, moved aside if the label is there.
 */
export function addHandles(
  all: Point[], points: Point[], bezier: string, label: Point, minGap: number, guide: Point[] = [],
): AddHandle[] {
  if (!points.length) {
    return [0.25, 0.75].map((t) => ({
      index: 0,
      at: (guide.length >= 2 ? pointAlong(guide, t) : bezierPoint(bezier, t)) ?? {
        x: all[0].x + (all[1].x - all[0].x) * t,
        y: all[0].y + (all[1].y - all[0].y) * t,
      },
    }));
  }
  return all.slice(1).map((p, i) => {
    const prev = all[i];
    let f = 0.5;
    const mid = { x: (prev.x + p.x) / 2, y: (prev.y + p.y) / 2 };
    if (Math.hypot(mid.x - label.x, mid.y - label.y) < minGap) f = 0.25;
    return { index: i, at: { x: prev.x + (p.x - prev.x) * f, y: prev.y + (p.y - prev.y) * f } };
  });
}

/** Seconds a message takes along one step of the path. */
export const STEP_SECONDS = 1.4;

/**
 * Key times of step `step` of `steps` in one loop of the message path: the dot runs during its own slot only, and the
 * loop ends with a short pause. All dots use the same document clock, so the steps follow each other.
 */
export function stepTiming(step: number, steps: number): { dur: number; start: number; end: number } {
  const dur = (steps + 0.5) * STEP_SECONDS;
  const clamp = (v: number) => Math.min(1, Math.max(0.0001, v));
  return { dur, start: clamp(((step - 1) * STEP_SECONDS) / dur), end: clamp((step * STEP_SECONDS) / dur) };
}

/** A dot travelling along the line during its step of the message path. */
function MessageDot({ path, step, steps, color }: { path: string; step: number; steps: number; color: string }) {
  const { dur, start, end } = stepTiming(step, steps);
  const times = `0;${start.toFixed(4)};${end.toFixed(4)};1`;
  return (
    <circle r={6} fill={color} stroke="#fff" strokeWidth={2} opacity={0} className="nsc-message-dot">
      <animateMotion dur={`${dur}s`} repeatCount="indefinite" path={path} keyPoints="0;0;1;1" keyTimes={times} calcMode="linear" />
      <animate
        attributeName="opacity"
        dur={`${dur}s`}
        repeatCount="indefinite"
        values="0;1;0"
        keyTimes={`0;${start.toFixed(4)};${end.toFixed(4)}`}
        calcMode="discrete"
      />
    </circle>
  );
}

/** Box of a node in canvas coordinates, once React Flow has measured it. */
function nodeRect(node: InternalNode | undefined): Rect | null {
  const width = node?.measured?.width;
  const height = node?.measured?.height;
  if (!node || !width || !height) return null;
  return { ...node.internals.positionAbsolute, width, height };
}

const round = (p: Point): Point => ({ x: Math.round(p.x / 5) * 5, y: Math.round(p.y / 5) * 5 });

function FlowEdgeComponent(props: EdgeProps<FlowEdgeType>) {
  const {
    id, source, target, data, selected, style, markerEnd,
    markerStart, label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding, labelBgBorderRadius, interactionWidth,
  } = props;
  const { edgesEditable, setEdgeStyle, defaultLine, stepCount, playing, reconnect } = useEditor();
  const [rewire, setRewire] = useState<{ end: 'source' | 'target'; at: Point } | null>(null);
  const { screenToFlowPosition } = useReactFlow();
  // Handles keep the same size on screen at every zoom level
  const zoom = useStore((s) => s.transform[2]);
  const flowId = data?.flow.id;
  const points = data?.points ?? [];
  const shape: LineShape = data?.line ?? defaultLine;

  // Ends sit on the side of each box that faces the other one (or the side chosen for this line), not on fixed handles
  const sourceRect = nodeRect(useInternalNode(source));
  const targetRect = nodeRect(useInternalNode(target));
  let { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = props;
  if (sourceRect && targetRect) {
    const ends = lineEnds(sourceRect, targetRect, points, data?.from, data?.to, data?.lane ?? 0);
    ({ x: sourceX, y: sourceY } = ends.source);
    ({ x: targetX, y: targetY } = ends.target);
    sourcePosition = baseSide(ends.sourceSide) as Position;
    targetPosition = baseSide(ends.targetSide) as Position;
  }

  const ends = { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition };
  const [bezier, bezierX, bezierY] = getBezierPath(ends);
  const step = shape === 'step' && !points.length ? getSmoothStepPath({ ...ends, borderRadius: 6 }) : null;
  const all = [{ x: sourceX, y: sourceY }, ...points, { x: targetX, y: targetY }];
  const geometry = lineGeometry(shape, all, points.length > 0, {
    curved: [bezier, bezierX, bezierY],
    step: step ? [step[0], step[1], step[2]] : [bezier, bezierX, bezierY],
  });
  const path = geometry.path;
  // Parallel lines between the same two boxes: labels spread along the lines instead of all in the middle
  const at = labelFraction(data?.lane ?? 0, source, target);
  const spread = at === 0.5 ? null
    : geometry.guide.length >= 2 ? pointAlong(geometry.guide, at) : bezierPoint(path, at);
  const { x: labelX, y: labelY } = spread ?? geometry.label;

  /** Drag the bend point at `index` (inserted first when `insert` is set) until the pointer is released. */
  const startDrag = useCallback((event: ReactPointerEvent, index: number, insert: boolean) => {
    if (flowId === undefined) return;
    event.stopPropagation();
    event.preventDefault();
    let current = [...points];
    if (insert) current.splice(index, 0, round(screenToFlowPosition({ x: event.clientX, y: event.clientY })));
    setEdgeStyle(flowId, { points: current });
    const move = (e: PointerEvent) => {
      current = current.map((p, i) => (i === index ? round(screenToFlowPosition({ x: e.clientX, y: e.clientY })) : p));
      setEdgeStyle(flowId, { points: current });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [flowId, points, screenToFlowPosition, setEdgeStyle]);

  /** Attach one end to a point of its box; clicking the point it is already fixed to lets it follow the other box. */
  const pickEnd = useCallback((end: 'from' | 'to', side: Side) => {
    if (flowId === undefined) return;
    setEdgeStyle(flowId, { [end]: data?.[end] === side ? undefined : side });
  }, [flowId, data, setEdgeStyle]);

  /** Drag a line end onto another object: the connection then starts or ends there (written to NetBox on release). */
  const startRewire = useCallback((event: ReactPointerEvent, end: 'source' | 'target') => {
    if (flowId === undefined || !reconnect) return;
    event.stopPropagation();
    event.preventDefault();
    const at = (e: { clientX: number; clientY: number }) => screenToFlowPosition({ x: e.clientX, y: e.clientY });
    setRewire({ end, at: at(event) });
    const move = (e: PointerEvent) => setRewire({ end, at: at(e) });
    const up = (e: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setRewire(null);
      reconnect(flowId, end, at(e));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [flowId, reconnect, screenToFlowPosition]);

  const removePoint = useCallback((index: number) => {
    if (flowId === undefined) return;
    setEdgeStyle(flowId, { points: points.filter((_, i) => i !== index) });
  }, [flowId, points, setEdgeStyle]);

  const showHandles = selected && edgesEditable;
  const scale = 1 / (zoom || 1);
  const place = (p: Point) => ({ transform: `translate(${p.x}px, ${p.y}px) scale(${scale}) translate(-50%, -50%)` });
  const resolved = sourceRect && targetRect
    ? lineEnds(sourceRect, targetRect, points, data?.from, data?.to, data?.lane ?? 0)
    : null;
  const anchors = showHandles && sourceRect && targetRect && resolved
    ? ([['from', sourceRect, resolved.sourceSide], ['to', targetRect, resolved.targetSide]] as const).flatMap(
      ([end, rect, current]) => SIDES.map((side) => ({
        end, side, at: anchorPoint(rect, side), fixed: data?.[end] === side, current: current === side,
      })))
    : [];
  // Reconnect grips sit just outside the two drawn ends of a connection line
  const grips = showHandles && reconnect && data?.kind === 'flow' && resolved
    ? ([['source', resolved.sourceSide, { x: sourceX, y: sourceY }], ['target', resolved.targetSide, { x: targetX, y: targetY }]] as const)
      .map(([end, side, at]) => {
        const out = 16 * scale;
        const edge = baseSide(side);
        const dx = edge === 'left' ? -out : edge === 'right' ? out : 0;
        const dy = edge === 'top' ? -out : edge === 'bottom' ? out : 0;
        return { end, at: { x: at.x + dx, y: at.y + dy } };
      })
    : [];
  const adds = showHandles
    ? addHandles(all, points, bezier, { x: labelX, y: labelY }, 40 * scale, geometry.guide)
    : [];

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={style}
        markerEnd={markerEnd}
        markerStart={markerStart}
        label={label}
        labelX={labelX}
        labelY={labelY}
        labelStyle={labelStyle}
        labelShowBg={labelShowBg}
        labelBgStyle={labelBgStyle}
        labelBgPadding={labelBgPadding}
        labelBgBorderRadius={labelBgBorderRadius}
        interactionWidth={interactionWidth ?? 20}
      />
      {rewire && (
        <path
          className="nsc-rewire-preview"
          d={polylinePath([rewire.end === 'source' ? { x: targetX, y: targetY } : { x: sourceX, y: sourceY }, rewire.at])}
        />
      )}
      {playing && data?.step && data.flow.status !== 'disabled' ? (
        <MessageDot path={path} step={data.step} steps={stepCount} color={(style?.stroke as string) ?? 'currentColor'} />
      ) : null}
      {showHandles && (
        <EdgeLabelRenderer>
          {adds.map((h, i) => (
            <div
              key={`add-${i}`}
              className="nsc-edge-handle nsc-edge-handle-add nodrag nopan"
              style={place(h.at)}
              title={t('Drag to bend the line')}
              onPointerDown={(e) => startDrag(e, h.index, true)}
            >
              <i className="mdi mdi-plus" />
            </div>
          ))}
          {anchors.map((a) => (
            <div
              key={`end-${a.end}-${a.side}`}
              className={`nsc-edge-anchor nodrag nopan${a.current ? ' current' : ''}${a.fixed ? ' fixed' : ''}`}
              style={place(a.at)}
              title={a.fixed
                ? t('Fixed here: click to let the line pick the nearest point again')
                : t(a.end === 'from' ? 'Start the line here' : 'End the line here')}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                pickEnd(a.end, a.side);
              }}
            />
          ))}
          {grips.map((g) => (
            <div
              key={`grip-${g.end}`}
              className="nsc-edge-grip nodrag nopan"
              style={place(g.at)}
              title={t(g.end === 'source' ? 'Drag onto another object to move the start of the connection' : 'Drag onto another object to move the end of the connection')}
              onPointerDown={(e) => startRewire(e, g.end)}
            >
              <i className="mdi mdi-cursor-move" />
            </div>
          ))}
          {points.map((p, i) => (
            <div
              key={`pt-${i}`}
              className="nsc-edge-handle nodrag nopan"
              style={place(p)}
              title={t('Drag to move, double-click to remove')}
              onPointerDown={(e) => startDrag(e, i, false)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                removePoint(i);
              }}
            />
          ))}
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const FlowEdge = memo(FlowEdgeComponent);

