import { type CanvasEdge, type CanvasNode, isObjectNode, nodeSize } from '../graph';

export type LayoutDirection = 'RIGHT' | 'DOWN';

export interface Box { x: number; y: number; width: number; height: number }

export const GROUP_PADDING = { top: 50, left: 30, bottom: 30, right: 30 };
export const GAP = 40;
/** Gap between boxes of one column, and between the bands of two hosts (rows of the flowchart). */
export const ROW_GAP = 24;
export const BAND_GAP = 48;
/** Smallest gap between two columns; it grows with the number of vertical line lanes it has to hold. */
export const COLUMN_GAP = 90;
export const LANE = 10;
/** Rows layout: at most this many leaves one behind the other; more wrap into further stacks side by side. */
export const STACK_MAX = 6;
/** Gap between two stacks side by side (holds the bus line of the next stack). */
export const STACK_GAP = 36;

/** Icons of device roles that mark a device as part of the network (router, switch, firewall, wireless controller). */
export const NETWORK_ICONS: ReadonlySet<string> = new Set([
  'mdi-router', 'mdi-router-network', 'mdi-switch', 'mdi-wall-fire', 'mdi-access-point-network', 'mdi-lan',
]);

/**
 * Column (layer) of a node, from the physical layer to the applications:
 * 0 circuits · 1 network devices · 2 prefixes and VLANs · 3 hosts (other devices, endpoints, clusters) · 4 VMs and
 * Kubernetes nodes · 5 services, IP addresses, DNS records, namespaces and other workloads · 6 applications · 7 links to other canvases.
 * A device counts as network device by its role icon or when it is cabled to two or more devices on the canvas.
 */
export function layerOf(node: CanvasNode, cablePeers: ReadonlyMap<string, ReadonlySet<string>> = new Map()): number {
  if (!isObjectNode(node) || !node.data.desc) return 3;
  const desc = node.data.desc;
  switch (desc.type) {
    case 'circuit': return 0;
    case 'device':
      return (desc.icon && NETWORK_ICONS.has(desc.icon)) || (cablePeers.get(node.id)?.size ?? 0) >= 2 ? 1 : 3;
    case 'prefix':
    case 'vlan': return 2;
    case 'endpoint':
    case 'cluster': return 3;
    case 'virtualmachine':
    case 'k8snode': return 4;
    case 'service':
    case 'ipaddress':
    case 'dnsrecord':
    case 'workload': return 5;
    case 'application': return 6;
    case 'canvas': return 7;
    default: return 3;
  }
}

export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
export const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length;

/** A box in the layout "frame": the flow always runs along x (left to right); DOWN is transposed at the end. */
export interface Item {
  id: string;
  node: CanvasNode;
  name: string;
  /** Column key (ordered); network devices get sub-columns by their distance from the hosts, stacks by position. */
  col: number;
  /** Column before any stacking. */
  baseCol: number;
  layer: number;
  w: number;
  h: number;
  x: number;
  y: number;
  placed: boolean;
  /** Stacked leaf: the parent it hangs under, its place in the stack (0 = first) and which stack (0 = first). */
  stackParent?: string;
  stackIndex?: number;
  stackCol?: number;
}

export interface Graph {
  items: Map<string, Item>;
  /** child -> host (service/IP -> device/VM, VM -> device, workload -> cluster) */
  hostOf: Map<string, string>;
  /** application -> services */
  servicesOf: Map<string, string[]>;
  /** undirected neighbours by any edge */
  peers: Map<string, Set<string>>;
  cablePeers: Map<string, Set<string>>;
}

function link(m: Map<string, Set<string>>, a: string, b: string) {
  if (!m.has(a)) m.set(a, new Set());
  if (!m.has(b)) m.set(b, new Set());
  m.get(a)!.add(b);
  m.get(b)!.add(a);
}

export function frameSize(n: CanvasNode, direction: LayoutDirection) {
  const s = nodeSize(n);
  return direction === 'RIGHT' ? s : { width: s.height, height: s.width };
}

export function buildGraph(objects: CanvasNode[], edges: CanvasEdge[], direction: LayoutDirection): Graph {
  const ids = new Set(objects.map((n) => n.id));
  const inside = edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target);
  const cablePeers = new Map<string, Set<string>>();
  for (const e of inside) if (e.data?.kind === 'cable') link(cablePeers, e.source, e.target);
  const items = new Map<string, Item>();
  for (const n of objects) {
    const size = frameSize(n, direction);
    const layer = layerOf(n, cablePeers);
    const name = isObjectNode(n) ? n.data.desc?.name ?? n.id : n.id;
    items.set(n.id, {
      id: n.id, node: n, name, col: layer, baseCol: layer, layer, w: size.width, h: size.height, x: 0, y: 0, placed: false,
    });
  }
  const hostOf = new Map<string, string>();
  const servicesOf = new Map<string, string[]>();
  const addService = (app: string, svc: string) => {
    const list = servicesOf.get(app) ?? [];
    if (!list.includes(svc)) list.push(svc);
    servicesOf.set(app, list);
  };
  for (const e of inside) {
    if (e.data?.kind === 'runs_on') hostOf.set(e.source, e.target);
    if (e.data?.kind === 'part_of') addService(e.target, e.source);
  }
  // Also from the objects themselves, so hidden "runs on"/"part of" lines do not change the layout
  for (const n of objects) {
    if (!isObjectNode(n) || !n.data.desc) continue;
    const d = n.data.desc;
    const host = d.service?.parent_key || d.host_key || null;
    if (host && ids.has(host) && !hostOf.has(n.id)) hostOf.set(n.id, host);
    for (const svc of d.application?.service_keys ?? []) if (ids.has(svc)) addService(n.id, svc);
  }
  // Workloads of a cluster (namespaces, applications without services) hang under it, so many of them are stacked
  for (const n of objects) {
    const d = isObjectNode(n) ? n.data.desc : undefined;
    const cluster = d?.cluster_key;
    if (!cluster || !ids.has(cluster) || hostOf.has(n.id)) continue;
    if (d.type === 'workload' || (d.type === 'application' && !servicesOf.has(n.id))) hostOf.set(n.id, cluster);
  }
  const peers = new Map<string, Set<string>>();
  for (const e of inside) link(peers, e.source, e.target);

  // Network devices: one sub-column per cable hop from the hosts (switch next to the hosts, router further left)
  const dist = new Map<string, number>();
  let frontier = [...items.values()].filter((i) => i.layer === 3).map((i) => i.id);
  for (let d = 1; frontier.length && d < 10; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const p of cablePeers.get(id) ?? []) {
        if (items.get(p)?.layer === 1 && !dist.has(p)) {
          dist.set(p, d);
          next.push(p);
        }
      }
    }
    frontier = next;
  }
  for (const item of items.values()) {
    if (item.layer === 1) item.col = item.baseCol = 1 + (10 - (dist.get(item.id) ?? 1)) / 100;
  }
  return { items, hostOf, servicesOf, peers, cablePeers };
}

/** Sub-column offset of the r-th box of a stack (far below the 0.01 steps between network sub-columns). */
export const STACK_STEP = 0.001;
/** Whether column `col` lies within the column range [lo, hi] (stack sub-columns belong to their base column). */
export const covers = (lo: number, hi: number, col: number) => col >= lo - 1e-9 && col <= hi + 0.0099;
