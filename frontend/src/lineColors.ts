import type { EdgeStyles, Flow } from './types';

/**
 * Line colour legend: connections of the canvas grouped by protocol and the colour drawn for them on this canvas
 * (Canvas.edge_styles). "HTTP · orange · 22" is one group; recolouring a group writes the colour to each of its lines,
 * so the canvas, exports and the picture all show it without a separate rule to keep in sync.
 */
export interface LineGroup {
  /** "<protocol>|<colour>", stable as long as protocol and colour stay. */
  key: string;
  protocol: string;
  label: string;
  /** rrggbb, or '' for the status colour (green / blue / gray). */
  color: string;
  flowIds: number[];
}

const protocolLabel = (f: Flow) => f.protocol_label || f.protocol.toUpperCase() || '—';

/** The colour drawn for a connection on this canvas: its own colour, or '' for the status colour. */
export function lineColor(styles: EdgeStyles, flowId: number): string {
  return styles[String(flowId)]?.color ?? '';
}

/** Groups by protocol and colour, largest first; each connection counted once. */
export function lineGroups(flows: Flow[], styles: EdgeStyles): LineGroup[] {
  const groups = new Map<string, LineGroup>();
  const seen = new Set<number>();
  for (const f of flows) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    const color = lineColor(styles, f.id);
    const key = `${f.protocol}|${color}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, protocol: f.protocol, label: protocolLabel(f), color, flowIds: [] };
      groups.set(key, g);
    }
    g.flowIds.push(f.id);
  }
  return [...groups.values()].sort((a, b) => b.flowIds.length - a.flowIds.length
    || a.label.localeCompare(b.label) || a.color.localeCompare(b.color));
}

/**
 * Colour for a new connection: when every other line of its protocol on this canvas has the same own colour, the new
 * one takes it too ("HTTP is orange here"). Otherwise none.
 */
export function inheritedColor(flows: Flow[], styles: EdgeStyles, flow: Flow): string {
  const colors = new Set(flows
    .filter((f) => f.id !== flow.id && f.protocol === flow.protocol)
    .map((f) => lineColor(styles, f.id)));
  if (colors.size !== 1) return '';
  return [...colors][0];
}
