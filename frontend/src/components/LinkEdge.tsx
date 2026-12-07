import { BaseEdge, getSmoothStepPath, Position, useInternalNode, type Edge, type EdgeProps, type InternalNode } from '@xyflow/react';
import { memo } from 'react';
import { baseSide, lineEnds, type Rect } from '../ends';
import type { FlowEdgeData } from '../graph';
import type { Point } from '../types';
import { halfway, polylinePath, stepPoints } from './FlowEdge';

/** Derived lines: cables, "runs on", "part of" and "member of". */
type LinkEdgeType = Edge<Exclude<FlowEdgeData, { kind: 'flow' | 'portal' }>, 'link'>;

/**
 * Path of a derived line. With a route from the auto layout: right angles through its bend points. Without: from the
 * side of each box facing the other one, cables as a step line (like a wiring plan), relations straight.
 */
export function linkGeometry(
  kind: string, source: Rect, target: Rect, route: { points?: Point[]; from?: string; to?: string },
): { path: string; label: Point } {
  const points = route.points ?? [];
  const ends = lineEnds(source, target, points, route.from as never, route.to as never);
  if (points.length) {
    const corners = stepPoints([ends.source, ...points, ends.target]);
    return { path: polylinePath(corners), label: halfway(corners) };
  }
  if (kind === 'cable') {
    const [path, x, y] = getSmoothStepPath({
      sourceX: ends.source.x, sourceY: ends.source.y, sourcePosition: baseSide(ends.sourceSide) as Position,
      targetX: ends.target.x, targetY: ends.target.y, targetPosition: baseSide(ends.targetSide) as Position,
      borderRadius: 6,
    });
    return { path, label: { x, y } };
  }
  const line = [ends.source, ends.target];
  return { path: polylinePath(line), label: halfway(line) };
}

function rectOf(node: InternalNode | undefined): Rect | null {
  const width = node?.measured?.width;
  const height = node?.measured?.height;
  if (!node || !width || !height) return null;
  return { ...node.internals.positionAbsolute, width, height };
}

function LinkEdgeComponent(props: EdgeProps<LinkEdgeType>) {
  const {
    id, source, target, data, style, label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding, labelBgBorderRadius,
    sourceX, sourceY, targetX, targetY,
  } = props;
  const sourceRect = rectOf(useInternalNode(source));
  const targetRect = rectOf(useInternalNode(target));
  const geometry = sourceRect && targetRect && data
    ? linkGeometry(data.kind, sourceRect, targetRect, data)
    : { path: polylinePath([{ x: sourceX, y: sourceY }, { x: targetX, y: targetY }]), label: { x: (sourceX + targetX) / 2, y: (sourceY + targetY) / 2 } };
  return (
    <BaseEdge
      id={id}
      path={geometry.path}
      style={style}
      label={label}
      labelX={geometry.label.x}
      labelY={geometry.label.y}
      labelStyle={labelStyle}
      labelShowBg={labelShowBg}
      labelBgStyle={labelBgStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={labelBgBorderRadius}
    />
  );
}

export const LinkEdge = memo(LinkEdgeComponent);
