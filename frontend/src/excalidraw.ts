/**
 * Export of a canvas as an Excalidraw scene (.excalidraw), for whiteboarding a copy of it.
 * Pure functions, covered by excalidraw.test.ts. The export is a snapshot: nothing links back to NetBox except the
 * element links to the objects' pages.
 */
import { lineEnds, type Side } from './ends';
import { absolutePosition, isGroupNode, isNoteNode, nodeSize, type CanvasEdge, type CanvasNode } from './graph';
import type { Point } from './types';

export interface SceneBox {
  id: string;
  kind: 'object' | 'group' | 'note';
  x: number;
  y: number;
  width: number;
  height: number;
  /** First line (bold-ish) and optional further lines. */
  title: string;
  lines?: string[];
  /** Fill (rrggbb with #); groups are drawn without fill. */
  background?: string;
  /** Stroke, e.g. the status color of the object. */
  stroke?: string;
  link?: string | null;
}

export interface SceneLine {
  id: string;
  source: string;
  target: string;
  /** Bend points in canvas coordinates. */
  points?: Point[];
  from?: Side;
  to?: Side;
  lane?: number;
  label?: string;
  color?: string;
  dashed?: boolean;
  /** Arrowheads: "end" for a one-way connection, "both" for bidirectional, "none" for structure lines. */
  arrows?: 'end' | 'both' | 'none';
}

type Element = Record<string, unknown> & { id: string; type: string; boundElements?: Array<{ id: string; type: string }> | null };

export interface ExcalidrawScene {
  type: 'excalidraw';
  version: 2;
  source: string;
  elements: Element[];
  appState: { viewBackgroundColor: string; gridSize: number | null };
  files: Record<string, never>;
}

const FONT_SIZE = 16;
const LINE_HEIGHT = 1.25;

/** Stable small integer from a string (Excalidraw wants a seed per element). */
export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2147483647 || 1;
}

/** Excalidraw element ids: letters, digits, "-" and "_". */
export function elementId(prefix: string, key: string): string {
  return `${prefix}-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

function base(id: string, type: string, x: number, y: number, width: number, height: number): Element {
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: hashSeed(id),
    version: 1,
    versionNonce: hashSeed(`${id}:nonce`),
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
  };
}

function textElement(id: string, text: string, x: number, y: number, width: number, extra: Record<string, unknown> = {}): Element {
  const lineCount = text.split('\n').length;
  return {
    ...base(id, 'text', x, y, width, lineCount * FONT_SIZE * LINE_HEIGHT),
    text,
    originalText: text,
    fontSize: FONT_SIZE,
    fontFamily: 2, // "Helvetica"/normal; 1 would be the hand-drawn font
    textAlign: 'center',
    verticalAlign: 'middle',
    containerId: null,
    autoResize: true,
    lineHeight: LINE_HEIGHT,
    ...extra,
  };
}


function bind(box: Element, id: string, type: string) {
  box.boundElements = [...(box.boundElements ?? []), { id, type }];
}

/**
 * Build the scene: groups first (behind), then boxes with their text, then arrows bound to the boxes they connect.
 * Lines whose source or target is not in `boxes` are skipped.
 */
export function toExcalidraw(boxes: SceneBox[], lines: SceneLine[], source = 'netbox-service-canvas'): ExcalidrawScene {
  const elements: Element[] = [];
  const shapes = new Map<string, { box: SceneBox; el: Element }>();
  const ordered = [...boxes].sort((a, b) => Number(b.kind === 'group') - Number(a.kind === 'group'));

  for (const box of ordered) {
    const id = elementId('box', box.id);
    if (box.kind === 'group') {
      const frame = {
        ...base(id, 'rectangle', box.x, box.y, box.width, box.height),
        strokeColor: box.stroke ?? '#868e96',
        strokeStyle: 'dashed',
        roundness: { type: 3 },
        link: box.link ?? null,
      };
      elements.push(frame);
      elements.push(textElement(elementId('label', box.id), box.title, box.x + 12, box.y + 8, Math.max(40, box.width - 24), {
        textAlign: 'left', verticalAlign: 'top', strokeColor: box.stroke ?? '#495057',
      }));
      continue;
    }
    const rect = {
      ...base(id, 'rectangle', box.x, box.y, box.width, box.height),
      strokeColor: box.stroke ?? '#1e1e1e',
      backgroundColor: box.background ?? 'transparent',
      strokeWidth: box.kind === 'object' ? 2 : 1,
      roundness: { type: 3 },
      link: box.link ?? null,
    };
    const text = [box.title, ...(box.lines ?? []).filter(Boolean)].join('\n');
    const textId = elementId('text', box.id);
    const label = textElement(textId, text, box.x + 8, box.y + 8, box.width - 16, { containerId: id });
    bind(rect, textId, 'text');
    elements.push(rect, label);
    shapes.set(box.id, { box, el: rect });
  }

  for (const line of lines) {
    const from = shapes.get(line.source);
    const to = shapes.get(line.target);
    if (!from || !to) continue;
    const id = elementId('line', line.id);
    // Same ends as on the canvas: the facing side (or the chosen one), parallel lines side by side
    const ends = lineEnds(from.box, to.box, line.points ?? [], line.from, line.to, line.lane ?? 0);
    const path = [ends.source, ...(line.points ?? []), ends.target];
    const x0 = path[0].x;
    const y0 = path[0].y;
    const rel = path.map((p) => [p.x - x0, p.y - y0]);
    const xs = rel.map((p) => p[0]);
    const ys = rel.map((p) => p[1]);
    const arrows = line.arrows ?? 'end';
    const arrow: Element = {
      ...base(id, 'arrow', x0, y0, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)),
      strokeColor: line.color ?? '#1e1e1e',
      strokeStyle: line.dashed ? 'dashed' : 'solid',
      strokeWidth: line.dashed ? 1 : 2,
      roundness: line.points?.length ? null : { type: 2 },
      points: rel,
      lastCommittedPoint: null,
      startBinding: { elementId: from.el.id, focus: 0, gap: 1 },
      endBinding: { elementId: to.el.id, focus: 0, gap: 1 },
      startArrowhead: arrows === 'both' ? 'arrow' : null,
      endArrowhead: arrows === 'none' ? null : 'arrow',
      elbowed: false,
    };
    bind(from.el, id, 'arrow');
    bind(to.el, id, 'arrow');
    elements.push(arrow);
    if (line.label) {
      const textId = elementId('linelabel', line.id);
      const mid = rel[Math.floor(rel.length / 2)];
      const prev = rel[Math.floor(rel.length / 2) - 1] ?? rel[0];
      const cx = x0 + (mid[0] + prev[0]) / 2;
      const cy = y0 + (mid[1] + prev[1]) / 2;
      const width = Math.min(220, line.label.length * FONT_SIZE * 0.55 + 8);
      elements.push(textElement(textId, line.label, cx - width / 2, cy - FONT_SIZE * 0.7, width, {
        containerId: id, fontSize: 12, strokeColor: line.color ?? '#1e1e1e',
      }));
      bind(arrow, textId, 'text');
    }
  }

  return {
    type: 'excalidraw',
    version: 2,
    source,
    elements,
    appState: { viewBackgroundColor: '#ffffff', gridSize: null },
    files: {},
  };
}

/** Fill colours per object type (Excalidraw's light palette). */
export const TYPE_FILLS: Record<string, string> = {
  device: '#d0ebff',
  virtualmachine: '#d3f9d8',
  service: '#fff3bf',
  application: '#eebefa',
  prefix: '#c3fae8',
  vlan: '#c3fae8',
  ipaddress: '#ffe8cc',
  circuit: '#ffe8cc',
  cluster: '#dbe4ff',
  dnsrecord: '#ffe8cc',
  endpoint: '#e7f5ff',
  k8snode: '#d0ebff',
  workload: '#dbe4ff',
};

const TYPE_LABELS: Record<string, string> = {
  device: 'Device', virtualmachine: 'VM', service: 'Service', application: 'App',
  prefix: 'Prefix', vlan: 'VLAN', ipaddress: 'IP', circuit: 'Circuit', canvas: 'Canvas', dnsrecord: 'DNS', endpoint: 'Endpoint',
  cluster: 'Cluster', k8snode: 'Node', workload: 'Workload',
};

/** Colours of the derived lines (the canvas draws them with CSS classes). */
const KIND_COLORS: Record<string, string> = {
  runs_on: '#868e96', part_of: '#9c27b0', cable: '#7c8aa0', member_of: '#0d9488', in_cluster: '#4263eb',
};

/**
 * Turn the editor's React Flow nodes and visible edges into scene boxes and lines. `origin` makes object links
 * absolute (e.g. "https://netbox.example.com"), so they still work in Excalidraw.
 */
export function sceneFromCanvas(nodes: CanvasNode[], edges: CanvasEdge[], origin = ''): { boxes: SceneBox[]; lines: SceneLine[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const boxes: SceneBox[] = nodes.map((n) => {
    const { x, y } = absolutePosition(n, byId);
    const { width, height } = nodeSize(n);
    if (isGroupNode(n)) return { id: n.id, kind: 'group', x, y, width, height, title: n.data.name, stroke: `#${n.data.color}` };
    if (isNoteNode(n)) {
      return { id: n.id, kind: 'note', x, y, width, height, title: n.data.text, background: `#${n.data.color}` };
    }
    const desc = n.data.desc;
    if (!desc) return { id: n.id, kind: 'object', x, y, width, height, title: n.data.key, lines: ['not available'] };
    const ports = desc.service?.ports?.length
      ? desc.service.ports_label || `${desc.service.protocol_label} ${desc.service.ports.join(', ')}`
      : '';
    return {
      id: n.id,
      kind: 'object',
      x,
      y,
      width,
      height: Math.max(height, 64),
      title: desc.name,
      lines: [TYPE_LABELS[desc.type] ?? desc.type, ports, desc.primary_ip ?? '', desc.subtitle].filter(Boolean),
      background: TYPE_FILLS[desc.type],
      stroke: desc.status?.color && /^[0-9a-f]{6}$/i.test(desc.status.color) ? `#${desc.status.color}` : undefined,
      link: desc.url ? `${origin}${desc.url}` : null,
    };
  });
  const lines: SceneLine[] = edges.map((e) => {
    const data = e.data;
    const label = typeof e.label === 'string' ? e.label : undefined;
    if (data?.kind === 'flow') {
      const stroke = (e.style?.stroke as string | undefined) ?? '#1e1e1e';
      return {
        id: e.id, source: e.source, target: e.target, label, points: data.points ?? [], from: data.from, to: data.to, lane: data.lane,
        color: stroke.startsWith('#') ? stroke : '#1e1e1e',
        dashed: data.flow.status !== 'active',
        arrows: data.flow.direction === 'bi' ? 'both' : 'end',
      };
    }
    const kind = data?.kind ?? '';
    // Derived lines and portal lines follow the route the auto layout stored for them, if any
    const route = data && 'points' in data ? { points: data.points ?? [], from: data.from, to: data.to } : {};
    return {
      id: e.id, source: e.source, target: e.target, label, ...route, color: KIND_COLORS[kind] ?? '#868e96',
      dashed: kind !== 'cable', arrows: kind === 'cable' ? 'none' : 'end',
    };
  });
  return { boxes, lines };
}
