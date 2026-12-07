/**
 * Quality checks for the automatic layout on a fixed "Testlabor"-like canvas. The geometry helpers here are
 * deliberately independent copies (anchor points, step corners, segment crossings), so these tests measure the result
 * of autoLayout instead of re-using the code they judge.
 */
import { describe, expect, it } from 'vitest';
import { autoLayout } from './layout';
import {
  cableEdge, flowEdge, groupNodeId, memberOfEdge, partOfEdge, runsOnEdge,
  type CanvasEdge, type CanvasNode,
} from './graph';
import type { Flow, ObjectDescriptor, ObjType, Point } from './types';

// ---------------------------------------------------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------------------------------------------------

const LABELS: Record<string, string> = {
  device: 'dcim.device', virtualmachine: 'virtualization.virtualmachine', service: 'ipam.service',
  application: 'netbox_service_canvas.application', prefix: 'ipam.prefix', vlan: 'ipam.vlan',
};

/** Expected column of each object type (network devices are devices with a router or switch icon). */
const LAYER: Record<string, number> = {
  network: 1, prefix: 2, vlan: 2, device: 3, virtualmachine: 4, service: 5, application: 6,
};

interface Spec { name: string; type: ObjType; icon?: string; group?: string; host?: string }

const SPECS: Spec[] = [
  { name: 'opnsense', type: 'device', icon: 'mdi-router' },
  { name: 'sw1', type: 'device', icon: 'mdi-switch' },
  { name: 'vlan10', type: 'vlan' },
  { name: 'net10', type: 'prefix' },
  { name: 'pve1', type: 'device', icon: 'mdi-server', group: 'rack' },
  { name: 'pve2', type: 'device', icon: 'mdi-server', group: 'rack' },
  { name: 'truenas', type: 'device', icon: 'mdi-nas' },
  { name: 'proxy-vm', type: 'virtualmachine', host: 'pve1' },
  { name: 'docker-vm', type: 'virtualmachine', host: 'pve1' },
  { name: 'db-vm', type: 'virtualmachine', host: 'pve1' },
  { name: 'auth-vm', type: 'virtualmachine', host: 'pve2' },
  { name: 'monitoring-vm', type: 'virtualmachine', host: 'pve2' },
  { name: 'wireguard', type: 'service', host: 'opnsense' },
  { name: 'unbound', type: 'service', host: 'opnsense' },
  { name: 'traefik', type: 'service', host: 'proxy-vm' },
  { name: 'paperless', type: 'service', host: 'docker-vm' },
  { name: 'immich', type: 'service', host: 'docker-vm' },
  { name: 'nextcloud', type: 'service', host: 'docker-vm' },
  { name: 'vaultwarden', type: 'service', host: 'docker-vm' },
  { name: 'postgres', type: 'service', host: 'db-vm' },
  { name: 'redis', type: 'service', host: 'db-vm' },
  { name: 'authelia', type: 'service', host: 'auth-vm' },
  { name: 'grafana', type: 'service', host: 'monitoring-vm' },
  { name: 'prometheus', type: 'service', host: 'monitoring-vm' },
  { name: 'nfs', type: 'service', host: 'truenas' },
  { name: 'smb', type: 'service', host: 'truenas' },
  { name: 'Immich', type: 'application' },
];

const keyOf = new Map<string, string>();
SPECS.forEach((s, i) => keyOf.set(s.name, `${LABELS[s.type]}:${i + 1}`));
const k = (name: string) => keyOf.get(name)!;
const specOf = new Map(SPECS.map((s) => [k(s.name), s]));

function expectedLayer(key: string): number {
  const s = specOf.get(key)!;
  if (s.type === 'device' && (s.icon === 'mdi-router' || s.icon === 'mdi-switch')) return LAYER.network;
  return LAYER[s.type];
}

function desc(s: Spec, i: number): ObjectDescriptor {
  return {
    key: k(s.name), type: s.type, id: i + 1, name: s.name, url: '/x/', status: null, primary_ip: null, subtitle: '',
    ...(s.icon ? { icon: s.icon } : {}),
  };
}

const RACK = groupNodeId('rack');

function fixtureNodes(): CanvasNode[] {
  const nodes: CanvasNode[] = [{
    id: RACK, type: 'group', position: { x: 1600, y: 40 }, width: 300, height: 260, style: { width: 300, height: 260 },
    data: { kind: 'group', clientKey: 'rack', dbId: 1, name: 'Rack', color: '607d8b' },
  }];
  // Deliberately messy start: a diagonal-ish scatter in input order
  SPECS.forEach((s, i) => {
    const inGroup = s.group === 'rack';
    nodes.push({
      id: k(s.name),
      type: 'object',
      // inside the group: one below the other; elsewhere a shuffled grid (no overlaps, but no sensible order either)
      position: inGroup
        ? { x: 30, y: s.name === 'pve1' ? 50 : 150 }
        : { x: ((i * 11) % 30 % 6) * 260, y: Math.floor(((i * 11) % 30) / 6) * 110 },
      ...(inGroup ? { parentId: RACK } : {}),
      width: 220,
      height: 64,
      data: { kind: 'object', key: k(s.name), dbId: i + 1, desc: desc(s, i) },
    });
  });
  nodes.push({
    id: 'note:n1', type: 'note', position: { x: 1600, y: 400 }, width: 220, height: 140,
    data: { kind: 'note', clientKey: 'n1', dbId: 1, text: 'Hinweis', color: 'ffeb3b' },
  });
  return nodes;
}

let flowId = 0;
function flow(source: string, target: string, kind: 'uses' | 'proxy' = 'uses', protocol = 'tcp'): Flow {
  flowId += 1;
  return {
    id: flowId, source: k(source), target: k(target), direction: 'uni', protocol, protocol_label: protocol,
    port: null, status: 'active', status_label: 'Active', data_description: '', description: '', hop_count: 0,
    kind, url: '/x/',
  };
}

const FLOWS: Flow[] = [
  flow('wireguard', 'traefik', 'proxy'),
  flow('traefik', 'paperless', 'proxy', 'https'),
  flow('traefik', 'immich', 'proxy', 'https'),
  flow('traefik', 'nextcloud', 'proxy', 'https'),
  flow('traefik', 'vaultwarden', 'proxy', 'https'),
  flow('traefik', 'authelia', 'proxy', 'https'),
  flow('authelia', 'grafana', 'proxy', 'https'),
  flow('paperless', 'postgres'),
  flow('immich', 'postgres'),
  flow('nextcloud', 'postgres'),
  flow('paperless', 'redis'),
  flow('immich', 'redis'),
  flow('nextcloud', 'redis'),
  flow('grafana', 'prometheus', 'uses', 'http'),
  flow('traefik', 'unbound', 'uses', 'udp'),
  flow('immich', 'nfs', 'uses', 'nfs'),
  flow('paperless', 'smb', 'uses', 'smb'),
  // two parallel connections between the same pair (lanes)
  flow('grafana', 'postgres'),
  flow('grafana', 'postgres', 'uses', 'http'),
];

function fixtureEdges(): CanvasEdge[] {
  const edges: CanvasEdge[] = [];
  const cable = (a: string, b: string) => edges.push(cableEdge({
    id: `cable:${a}-${b}`, source: k(a), target: k(b), interfaces: [['eth0', 'eth1']], cable_ids: [1], active: true, patched: false,
  }));
  cable('opnsense', 'sw1');
  cable('sw1', 'pve1');
  cable('sw1', 'pve2');
  cable('sw1', 'truenas');
  for (const s of SPECS) {
    if (s.host) edges.push(runsOnEdge({ id: `runs_on:${k(s.name)}`, source: k(s.name), target: k(s.host) }));
  }
  edges.push(partOfEdge({ id: 'part_of:immich', source: k('immich'), target: k('Immich') }));
  edges.push(memberOfEdge({ id: 'member_of:net10-vlan10', source: k('net10'), target: k('vlan10') }));
  for (const d of ['pve1', 'pve2', 'truenas']) {
    edges.push(memberOfEdge({ id: `member_of:${d}`, source: k(d), target: k('net10') }));
  }
  const pair = new Map<string, number>();
  for (const f of FLOWS) {
    const p = [f.source, f.target].sort().join('|');
    pair.set(p, (pair.get(p) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  for (const f of FLOWS) {
    const p = [f.source, f.target].sort().join('|');
    const n = pair.get(p)!;
    const i = seen.get(p) ?? 0;
    seen.set(p, i + 1);
    edges.push(flowEdge(f, undefined, n > 1 ? i - (n - 1) / 2 : 0));
  }
  return edges;
}

// ---------------------------------------------------------------------------------------------------------------------
// Independent geometry
// ---------------------------------------------------------------------------------------------------------------------

interface Box { x: number; y: number; width: number; height: number }

function absolute(nodes: CanvasNode[]): Map<string, Box> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const result = new Map<string, Box>();
  for (const n of nodes) {
    let x = n.position.x;
    let y = n.position.y;
    let p = n.parentId ? byId.get(n.parentId) : undefined;
    while (p) {
      x += p.position.x;
      y += p.position.y;
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    const width = (n.width ?? (n.style?.width as number | undefined) ?? 220);
    const height = (n.height ?? (n.style?.height as number | undefined) ?? 64);
    result.set(n.id, { x, y, width, height });
  }
  return result;
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5
  && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const inside = (a: Box, outer: Box) => a.x >= outer.x - 0.5 && a.y >= outer.y - 0.5
  && a.x + a.width <= outer.x + outer.width + 0.5 && a.y + a.height <= outer.y + outer.height + 0.5;

const center = (r: Box): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

function facing(r: Box, toward: Point): string {
  const c = center(r);
  const dx = (toward.x - c.x) / Math.max(r.width, 1);
  const dy = (toward.y - c.y) / Math.max(r.height, 1);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  const half = toward.x < c.x ? 'left' : 'right';
  return dy >= 0 ? `bottom-${half}` : `top-${half}`;
}

function anchor(r: Box, side: string, shift = 0): Point {
  const edge = side.startsWith('top') ? 'top' : side.startsWith('bottom') ? 'bottom' : side;
  if (edge === 'top' || edge === 'bottom') {
    const f = side.endsWith('-left') ? 0.25 : side.endsWith('-right') ? 0.75 : 0.5;
    const x = Math.max(r.x + 6, Math.min(r.x + r.width - 6, r.x + r.width * f + shift));
    return { x, y: edge === 'top' ? r.y : r.y + r.height };
  }
  const sy = Math.max(-r.height / 2 + 6, Math.min(r.height / 2 - 6, shift));
  return { x: edge === 'left' ? r.x : r.x + r.width, y: r.y + r.height / 2 + sy };
}

function corners(points: Point[]): Point[] {
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (Math.abs(a.x - b.x) > 0.5 && Math.abs(a.y - b.y) > 0.5) {
      const mx = (a.x + b.x) / 2;
      out.push({ x: mx, y: a.y }, { x: mx, y: b.y });
    }
    out.push(b);
  }
  return out;
}

type Seg = [Point, Point];

function properCross(a: Seg, b: Seg): boolean {
  const o = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(b[0], b[1], a[0]);
  const d2 = o(b[0], b[1], a[1]);
  const d3 = o(a[0], a[1], b[0]);
  const d4 = o(a[0], a[1], b[1]);
  const eps = 1e-6;
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}

function segments(poly: Point[]): Seg[] {
  const out: Seg[] = [];
  for (let i = 1; i < poly.length; i++) out.push([poly[i - 1], poly[i]]);
  return out;
}

type Route = { points: Point[]; from: string; to: string };

/**
 * Drawn polyline of every edge. Flows with a route: anchors on the routed sides plus the bend points; flows without a
 * route: straight between the facing sides. Cables: step line between the facing sides. Relations: straight line
 * between the facing sides when `facingRelations`, else from the right handle of the source to the left of the target
 * (how React Flow draws a plain straight edge).
 */
function polylines(
  nodes: CanvasNode[], edges: CanvasEdge[], routes: Record<string, Route>, facingRelations: boolean,
): Map<string, Point[]> {
  const boxes = absolute(nodes);
  const result = new Map<string, Point[]>();
  for (const e of edges) {
    const s = boxes.get(e.source);
    const t = boxes.get(e.target);
    if (!s || !t) continue;
    const kind = e.data?.kind;
    const routed = routes[e.id];
    if (routed && kind !== 'flow') {
      result.set(e.id, [anchor(s, routed.from), ...routed.points, anchor(t, routed.to)]);
    } else if (kind === 'flow') {
      const lane = (e.data as { lane?: number }).lane ?? 0;
      const r = routes[e.id];
      if (r) {
        result.set(e.id, [anchor(s, r.from, lane * 16), ...r.points, anchor(t, r.to, lane * 16)]);
      } else {
        result.set(e.id, [anchor(s, facing(s, center(t)), lane * 16), anchor(t, facing(t, center(s)), lane * 16)]);
      }
    } else if (kind === 'cable' && facingRelations) {
      result.set(e.id, corners([anchor(s, facing(s, center(t))), anchor(t, facing(t, center(s)))]));
    } else if (facingRelations) {
      result.set(e.id, [anchor(s, facing(s, center(t))), anchor(t, facing(t, center(s)))]);
    } else {
      result.set(e.id, [anchor(s, 'right'), anchor(t, 'left')]);
    }
  }
  return result;
}

function crossings(lines: Map<string, Point[]>): number {
  const list = [...lines.values()].map(segments);
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      for (const a of list[i]) for (const b of list[j]) if (properCross(a, b)) n += 1;
    }
  }
  return n;
}

/**
 * Line crossings on this fixture. Before this rework (ELK, v0.8.0): 44 as drawn then. The strict flowchart rows
 * (one column per object type, every service in the one service column) route connections between services as loops
 * beside that column; with barycentre sweeps only that gave 50. Choosing the best of the sweeps by counted crossings
 * plus the transpose step of Graphviz dot gives 37 (columns) and 44 (rows). The values are ceilings against
 * regressions with a little room, not targets.
 */
const MAX_CROSSINGS = 40;
const MAX_CROSSINGS_DOWN = 48;

// ---------------------------------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------------------------------

async function run(direction: 'RIGHT' | 'DOWN' = 'RIGHT') {
  const nodes = fixtureNodes();
  const edges = fixtureEdges();
  const result = await autoLayout(nodes, edges, 10, { direction });
  return { nodes, edges, result };
}

function checkNoOverlap(nodes: CanvasNode[]) {
  const boxes = absolute(nodes);
  const leaves = nodes.filter((n) => n.type !== 'group');
  const problems: string[] = [];
  for (let i = 0; i < leaves.length; i++) {
    for (let j = i + 1; j < leaves.length; j++) {
      if (overlap(boxes.get(leaves[i].id)!, boxes.get(leaves[j].id)!)) problems.push(`${leaves[i].id} / ${leaves[j].id}`);
    }
  }
  for (const n of leaves) {
    if (n.parentId && !inside(boxes.get(n.id)!, boxes.get(n.parentId)!)) problems.push(`${n.id} outside ${n.parentId}`);
    for (const g of nodes.filter((x) => x.type === 'group' && x.id !== n.parentId)) {
      if (overlap(boxes.get(n.id)!, boxes.get(g.id)!)) problems.push(`${n.id} overlaps group ${g.id}`);
    }
  }
  return problems;
}

function checkLayers(nodes: CanvasNode[], axis: 'x' | 'y') {
  const boxes = absolute(nodes);
  const problems: string[] = [];
  const scopes = new Map<string, CanvasNode[]>();
  for (const n of nodes) {
    if (n.type !== 'object') continue;
    const scope = n.parentId ?? '';
    scopes.set(scope, [...(scopes.get(scope) ?? []), n]);
  }
  for (const [scope, members] of scopes) {
    const byLayer = new Map<number, number[]>();
    for (const n of members) {
      const l = expectedLayer(n.id);
      byLayer.set(l, [...(byLayer.get(l) ?? []), boxes.get(n.id)![axis]]);
    }
    const layers = [...byLayer.keys()].sort((a, b) => a - b);
    for (let i = 1; i < layers.length; i++) {
      const before = Math.max(...byLayer.get(layers[i - 1])!);
      const after = Math.min(...byLayer.get(layers[i])!);
      if (!(before < after)) problems.push(`scope "${scope}": layer ${layers[i - 1]} (max ${before}) not before layer ${layers[i]} (min ${after})`);
    }
  }
  return problems;
}

describe('auto layout quality (Testlabor fixture)', () => {
  it('places no node on top of another; group members stay inside their group', async () => {
    const { result } = await run();
    expect(checkNoOverlap(result.nodes)).toEqual([]);
  });

  it('orders the columns by type: network devices, networks, hosts, VMs, services, applications', async () => {
    const { result } = await run();
    expect(checkLayers(result.nodes, 'x')).toEqual([]);
  });

  it('orders the rows by type when laid out downwards', async () => {
    const { result } = await run('DOWN');
    expect(checkLayers(result.nodes, 'y')).toEqual([]);
    expect(checkNoOverlap(result.nodes)).toEqual([]);
  });

  it('routes every line (connections, cables, relations) with right angles only', async () => {
    const { edges, result } = await run();
    const lines = polylines(result.nodes, edges, result.routes, true);
    const bad: string[] = [];
    for (const e of edges) {
      if (!result.routes[e.id]) { bad.push(`${e.id}: no route`); continue; }
      for (const [a, b] of segments(lines.get(e.id)!)) {
        if (Math.abs(a.x - b.x) > 0.5 && Math.abs(a.y - b.y) > 0.5) bad.push(`${e.id}: (${a.x},${a.y})-(${b.x},${b.y})`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('keeps line crossings under the ceiling', async () => {
    const { edges, result } = await run();
    expect(crossings(polylines(result.nodes, edges, result.routes, true))).toBeLessThanOrEqual(MAX_CROSSINGS);
  });

  it('keeps line crossings under the ceiling when laid out downwards', async () => {
    const { edges, result } = await run('DOWN');
    expect(crossings(polylines(result.nodes, edges, result.routes, true))).toBeLessThanOrEqual(MAX_CROSSINGS_DOWN);
  });

  it('keeps a group of a host with its VMs as one compact block (regression: the drawing exploded in height)', async () => {
    // "rack" holds pve1, pve2 and the VMs of pve1: members of one band, so the group must not span the drawing
    const nodes = fixtureNodes().map((n) => (['proxy-vm', 'docker-vm', 'db-vm'].some((name) => n.id === k(name))
      ? { ...n, parentId: RACK, position: { x: 30, y: 60 } } : n));
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const plain = await autoLayout(fixtureNodes(), fixtureEdges(), 10, { direction });
      const result = await autoLayout(nodes, fixtureEdges(), 10, { direction });
      expect(checkNoOverlap(result.nodes), direction).toEqual([]);
      const size = (list: CanvasNode[]) => {
        const all = [...absolute(list).values()];
        return (Math.max(...all.map((b) => b.x + b.width)) - Math.min(...all.map((b) => b.x)))
          * (Math.max(...all.map((b) => b.y + b.height)) - Math.min(...all.map((b) => b.y)));
      };
      // about as large as without the group (padding only), not orders of magnitude larger
      expect(size(result.nodes), direction).toBeLessThan(size(plain.nodes) * 1.5);
      const boxes = absolute(result.nodes);
      const rack = boxes.get(RACK)!;
      const members = ['pve1', 'pve2', 'proxy-vm', 'docker-vm', 'db-vm'].map((name) => boxes.get(k(name))!);
      const across = direction === 'RIGHT' ? 'height' : 'width';
      const span = (direction === 'RIGHT'
        ? Math.max(...members.map((b) => b.y + b.height)) - Math.min(...members.map((b) => b.y))
        : Math.max(...members.map((b) => b.x + b.width)) - Math.min(...members.map((b) => b.x)));
      expect(rack[across], direction).toBeLessThan(span + 200);
    }
  });

  it('puts every object type in exactly one column (network devices: one per cable hop)', async () => {
    const { result } = await run();
    const boxes = absolute(result.nodes);
    for (const layer of [2, 3, 4, 5, 6]) {
      const xs = new Set(SPECS.filter((sp) => expectedLayer(k(sp.name)) === layer).map((sp) => boxes.get(k(sp.name))!.x));
      expect(xs.size, `layer ${layer}`).toBe(1);
    }
    // the switch (cabled to the hosts) sits right of the router (cabled to the switch only)
    expect(boxes.get(k('opnsense'))!.x).toBeLessThan(boxes.get(k('sw1'))!.x);
  });

  it('builds a band per host: VMs right of their host, services right of their VM, centred like a flowchart', async () => {
    const { result } = await run();
    const boxes = absolute(result.nodes);
    const mid = (name: string) => boxes.get(k(name))!.y + boxes.get(k(name))!.height / 2;
    const childrenOf = (host: string) => SPECS.filter((sp) => sp.host === host).map((sp) => sp.name);
    for (const parent of ['pve1', 'pve2', 'proxy-vm', 'docker-vm', 'db-vm', 'auth-vm', 'monitoring-vm', 'truenas']) {
      const kids = childrenOf(parent);
      const ys = kids.map(mid);
      expect(Math.min(...ys), parent).toBeLessThanOrEqual(mid(parent) + 1);
      expect(Math.max(...ys), parent).toBeGreaterThanOrEqual(mid(parent) - 1);
      for (const kid of kids) expect(boxes.get(k(kid))!.x, `${kid} right of ${parent}`).toBeGreaterThan(boxes.get(k(parent))!.x);
    }
    // bands do not interleave: everything of pve1 is above everything of pve2 (or the other way round)
    const band = (host: string) => [host, ...childrenOf(host), ...childrenOf(host).flatMap(childrenOf)].map(mid);
    const a = band('pve1');
    const b = band('pve2');
    expect(Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a)).toBe(true);
    // the application sits at the height of its service
    expect(Math.abs(mid('Immich') - mid('immich'))).toBeLessThan(1);
  });

  it('gives the same positions when run twice', async () => {
    const { edges, result } = await run();
    const again = await autoLayout(result.nodes, edges, 10);
    const pos = (list: CanvasNode[]) => Object.fromEntries(list.map((n) => [n.id, [Math.round(n.position.x), Math.round(n.position.y)]]));
    expect(pos(again.nodes)).toEqual(pos(result.nodes));
  });

  it('lays out only the selection and leaves everything else where it was', async () => {
    const nodes = fixtureNodes();
    const edges = fixtureEdges();
    const only = new Set([k('postgres'), k('redis'), k('paperless'), k('immich'), k('nextcloud')]);
    const result = await autoLayout(nodes, edges, 10, { only });
    for (const n of nodes) {
      if (only.has(n.id)) continue;
      const after = result.nodes.find((x) => x.id === n.id)!;
      expect(after.position, n.id).toEqual(n.position);
    }
    expect(checkNoOverlap(result.nodes)).toEqual([]);
    // services form one column: one object type, one column
    const boxes = absolute(result.nodes);
    expect(new Set([...only].map((id) => boxes.get(id)!.x)).size).toBe(1);
    // routes only for lines between selected objects
    for (const id of Object.keys(result.routes)) {
      const e = edges.find((x) => x.id === id)!;
      expect(only.has(e.source) && only.has(e.target), id).toBe(true);
    }
  });

  it('keeps groups apart from each other and from non-members, also when members are scattered', async () => {
    // "rack" holds pve1 and pve2; a second group holds services of different VMs and hosts; a third one a lone VM
    const nodes = fixtureNodes();
    const extra: CanvasNode[] = [
      { id: groupNodeId('apps'), type: 'group', position: { x: 2000, y: 600 }, width: 300, height: 300, style: { width: 300, height: 300 },
        data: { kind: 'group', clientKey: 'apps', dbId: 2, name: 'Apps', color: '2196f3' } },
      { id: groupNodeId('mon'), type: 'group', position: { x: 2400, y: 600 }, width: 300, height: 300, style: { width: 300, height: 300 },
        data: { kind: 'group', clientKey: 'mon', dbId: 3, name: 'Monitoring', color: '4caf50' } },
    ];
    const moved = nodes.map((n) => {
      if (['paperless', 'nfs', 'grafana'].some((name) => n.id === k(name))) return { ...n, parentId: groupNodeId('apps'), position: { x: 30, y: 60 } };
      if (n.id === k('monitoring-vm')) return { ...n, parentId: groupNodeId('mon'), position: { x: 30, y: 60 } };
      return n;
    });
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const result = await autoLayout([...extra, ...moved], fixtureEdges(), 10, { direction });
      expect(checkNoOverlap(result.nodes), direction).toEqual([]);
      const boxes = absolute(result.nodes);
      const groups = result.nodes.filter((n) => n.type === 'group');
      for (let i = 0; i < groups.length; i++) {
        for (let j = i + 1; j < groups.length; j++) {
          expect(overlap(boxes.get(groups[i].id)!, boxes.get(groups[j].id)!), `${direction}: ${groups[i].id} / ${groups[j].id}`).toBe(false);
        }
      }
    }
  });

  it('stacks the services of a VM under it when laid out downwards, so the drawing stays narrow', async () => {
    const down = await run('DOWN');
    const right = await run('RIGHT');
    const boxes = absolute(down.result.nodes);
    const docker = ['paperless', 'immich', 'nextcloud', 'vaultwarden'].map((name) => boxes.get(k(name))!);
    // one column under docker-vm (same x), one below the other
    expect(new Set(docker.map((b) => b.x)).size).toBe(1);
    expect(new Set(docker.map((b) => b.y)).size).toBe(docker.length);
    const extent = (nodes: CanvasNode[], axis: 'x' | 'y') => {
      const all = [...absolute(nodes).values()];
      const size = axis === 'x' ? 'width' : 'height';
      return Math.max(...all.map((b) => b[axis] + b[size])) - Math.min(...all.map((b) => b[axis]));
    };
    // far narrower than all services side by side
    const services = SPECS.filter((sp) => sp.type === 'service').length;
    expect(extent(down.result.nodes, 'x')).toBeLessThan(services * 220 * 0.7);
    expect(right.result.nodes.length).toBe(down.result.nodes.length);
  });

  it('keeps objects in a group they were only drawn into (a group without members around them)', async () => {
    // a second group drawn around wireguard and unbound, which are not its members
    const nodes = fixtureNodes();
    const boxes = absolute(nodes);
    const around = ['wireguard', 'unbound'].map((name) => boxes.get(k(name))!);
    const x = Math.min(...around.map((b) => b.x)) - 20;
    const y = Math.min(...around.map((b) => b.y)) - 40;
    const drawn: CanvasNode = {
      id: groupNodeId('edge'), type: 'group', position: { x, y },
      width: Math.max(...around.map((b) => b.x + b.width)) + 20 - x, height: Math.max(...around.map((b) => b.y + b.height)) + 20 - y,
      data: { kind: 'group', clientKey: 'edge', dbId: 5, name: 'Edge', color: '607d8b' },
    };
    const inside = nodes.filter((n) => n.type === 'object' && !n.parentId).filter((n) => {
      const b = boxes.get(n.id)!;
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      return cx >= x && cx <= x + drawn.width! && cy >= y && cy <= y + drawn.height!;
    }).map((n) => n.id);
    expect(inside).toEqual(expect.arrayContaining([k('wireguard'), k('unbound')]));
    const result = await autoLayout([drawn, ...nodes], fixtureEdges(), 10, { direction: 'DOWN' });
    for (const id of inside) expect(result.nodes.find((n) => n.id === id)!.parentId, id).toBe(drawn.id);
    expect(checkNoOverlap(result.nodes)).toEqual([]);
  });

  it('leaves an empty canvas alone', async () => {
    const result = await autoLayout([], [], 10);
    expect(result.nodes).toEqual([]);
    expect(result.routes).toEqual({});
  });
});

export const __test = { fixtureNodes, fixtureEdges, polylines, crossings, absolute };
