import { SIDES, type Side } from './ends';

/** The points a newly drawn line was started from and dropped on; unset = the line picks the facing point itself. */
export interface DrawnEnds {
  from?: Side;
  to?: Side;
}

/** The connect dots of a box carry the name of their attachment point as handle id. */
export function sideOfHandle(handle: string | null | undefined): Side | undefined {
  return SIDES.find((side) => side === handle);
}

/**
 * Where a drawn line was dropped: the box under the pointer wins, so a dot of a neighbouring box within snapping
 * distance cannot take the line. Beside every box, the dot the line snapped to counts. Dropped on the box itself
 * (no dot of it snapped), the end stays free.
 */
export function dropTarget(
  under: string | null, snapped: { nodeId: string; id?: string | null } | null,
): { key: string; to?: Side } | null {
  const key = under ?? snapped?.nodeId;
  if (!key) return null;
  const to = snapped?.nodeId === key ? sideOfHandle(snapped.id) : undefined;
  return { key, ...(to ? { to } : {}) };
}

/** The drawn ends for a line as NetBox returned it: swapped when it runs the other way round (cables, "runs on"). */
export function endsForLine(drawnFrom: string, line: { source: string }, ends: DrawnEnds): DrawnEnds {
  return line.source === drawnFrom ? { from: ends.from, to: ends.to } : { from: ends.to, to: ends.from };
}
