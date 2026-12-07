import { BaseEdge, useInternalNode, type Edge, type EdgeProps, type InternalNode } from '@xyflow/react';
import { memo } from 'react';
import { useEditor } from '../context';
import { lineEnds, type Rect, type Side } from '../ends';
import type { FlowEdgeData } from '../graph';
import { roundedPath } from '../ortho';
import type { Point } from '../types';
import { halfway, polylinePath, stepCorners } from './FlowEdge';
import { OrthoHandles } from './OrthoHandles';

/** Derived lines: "runs on", "part of" and "member of" (cables use the cable edge). */
type LinkEdgeType = Edge<Exclude<FlowEdgeData, { kind: 'flow' | 'portal' }>, 'link'>;

/**
 * Geometry of a derived line: right angles from the side of each box facing the other one, through the corners of
 * its route (from the auto layout or edited by hand), like every other line of the map.
 */
export function linkGeometry(
  source: Rect, target: Rect, route: { points?: Point[]; from?: string; to?: string },
): { path: string; label: Point; corners: Point[]; from: Side; to: Side } {
  const points = route.points ?? [];
  const ends = lineEnds(source, target, points, route.from as Side | undefined, route.to as Side | undefined);
  const corners = stepCorners(ends, points, { source, target });
  return { path: roundedPath(corners), label: halfway(corners), corners, from: ends.sourceSide, to: ends.targetSide };
}

function rectOf(node: InternalNode | undefined): Rect | null {
  const width = node?.measured?.width;
  const height = node?.measured?.height;
  if (!node || !width || !height) return null;
  return { ...node.internals.positionAbsolute, width, height };
}

function LinkEdgeComponent(props: EdgeProps<LinkEdgeType>) {
  const {
    id, source, target, data, selected, style, label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding,
    labelBgBorderRadius, sourceX, sourceY, targetX, targetY, interactionWidth,
  } = props;
  const { edgesEditable } = useEditor();
  const sourceRect = rectOf(useInternalNode(source));
  const targetRect = rectOf(useInternalNode(target));
  const geometry = sourceRect && targetRect && data ? linkGeometry(sourceRect, targetRect, data) : null;
  const path = geometry?.path ?? polylinePath([{ x: sourceX, y: sourceY }, { x: targetX, y: targetY }]);
  const at = geometry?.label ?? { x: (sourceX + targetX) / 2, y: (sourceY + targetY) / 2 };
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={style}
        label={label}
        labelX={at.x}
        labelY={at.y}
        labelStyle={labelStyle}
        labelShowBg={labelShowBg}
        labelBgStyle={labelBgStyle}
        labelBgPadding={labelBgPadding}
        labelBgBorderRadius={labelBgBorderRadius}
        interactionWidth={interactionWidth ?? 16}
      />
      {selected && edgesEditable && geometry && (
        <OrthoHandles corners={geometry.corners} styleKey={id} from={geometry.from} to={geometry.to} />
      )}
    </>
  );
}

export const LinkEdge = memo(LinkEdgeComponent);
