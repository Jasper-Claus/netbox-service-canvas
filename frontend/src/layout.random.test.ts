/**
 * Property tests for the automatic layout on random canvases: whatever the groups look like (a host with its VMs,
 * services of different hosts, nested groups, groups of network devices or networks only, everything mixed), groups
 * never overlap each other or non-members, members stay inside, and the drawing stays about as large as its boxes.
 * Geometry comes from the independent helpers of the quality tests.
 */
import { describe, expect, it } from 'vitest';
import { autoLayout } from './layout';
import { __test } from './layout.quality.test';
import {
  cableEdge, flowEdge, groupNodeId, memberOfEdge, partOfEdge, runsOnEdge, type CanvasEdge, type CanvasNode,
} from './graph';
import type { Flow, ObjectDescriptor, ObjType } from './types';

const { absolute } = __test;

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LABEL: Record<string, string> = {
  device: 'dcim.device', virtualmachine: 'virtualization.virtualmachine', service: 'ipam.service', prefix: 'ipam.prefix',
  vlan: 'ipam.vlan', application: 'netbox_service_canvas.application', circuit: 'circuits.circuit',
  canvas: 'netbox_service_canvas.canvas', ipaddress: 'ipam.ipaddress',
};

interface Canvas { nodes: CanvasNode[]; edges: CanvasEdge[] }

export function randomCanvas(seed: number): Canvas {
  const rnd = prng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T,>(list: T[]) => list[Math.floor(rnd() * list.length)];
  const some = <T,>(list: T[], p: number) => list.filter(() => rnd() < p);
  let id = 0;
  const objects: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  const add = (type: ObjType, icon?: string, extra: Partial<ObjectDescriptor> = {}) => {
    id += 1;
    const key = `${LABEL[type]}:${id}`;
    const desc: ObjectDescriptor = {
      key, type, id, name: `${type}-${id}`, url: '/x/', status: null, primary_ip: null, subtitle: '', ...(icon ? { icon } : {}), ...extra,
    };
    objects.push({
      id: key, type: 'object', position: { x: int(0, 3000), y: int(0, 3000) }, width: pick([220, 220, 260]), height: pick([64, 64, 80]),
      data: { kind: 'object', key, dbId: id, desc },
    });
    return key;
  };
  const cable = (a: string, b: string) => edges.push(cableEdge({
    id: `cable:${a}-${b}`, source: a, target: b, interfaces: [['eth0', 'eth1']], cable_ids: [1], active: true, patched: false,
  }));
  const routers = Array.from({ length: int(0, 2) }, () => add('device', 'mdi-router'));
  const switches = Array.from({ length: int(0, 3) }, () => add('device', 'mdi-switch'));
  const prefixes = Array.from({ length: int(0, 3) }, () => add('prefix'));
  const vlans = Array.from({ length: int(0, 2) }, () => add('vlan'));
  const hosts = Array.from({ length: int(1, 6) }, () => add('device', 'mdi-server'));
  const circuits = Array.from({ length: int(0, 1) }, () => add('circuit'));
  const links = Array.from({ length: int(0, 1) }, () => add('canvas'));
  for (const r of routers) for (const s of switches) if (rnd() < 0.7) cable(r, s);
  for (const c of circuits) if (routers.length) cable(c, pick(routers));
  for (const h of hosts) if (switches.length) cable(pick(switches), h);
  for (const h of hosts) for (const p of some(prefixes, 0.5)) edges.push(memberOfEdge({ id: `member_of:${h}-${p}`, source: h, target: p }));
  for (const p of prefixes) if (vlans.length) edges.push(memberOfEdge({ id: `member_of:${p}`, source: p, target: pick(vlans) }));
  const vms: string[] = [];
  const services: string[] = [];
  const hostOfVm = new Map<string, string>();
  const runsOn = (child: string, host: string) => edges.push(runsOnEdge({ id: `runs_on:${child}`, source: child, target: host }));
  for (const h of [...hosts, ...routers]) {
    const isRouter = routers.includes(h);
    for (let i = 0, n = isRouter ? int(0, 2) : int(0, 4); i < n; i++) {
      if (isRouter || rnd() < 0.3) {
        const s = add('service');
        runsOn(s, h);
        services.push(s);
        continue;
      }
      const vm = add('virtualmachine');
      runsOn(vm, h);
      vms.push(vm);
      hostOfVm.set(vm, h);
      for (let k = 0, m = int(0, 9); k < m; k++) {
        const s = add('service');
        runsOn(s, vm);
        services.push(s);
      }
    }
  }
  for (let i = 0, n = int(0, 2); i < n; i++) services.push(add('ipaddress'));
  const apps = Array.from({ length: services.length ? int(0, 3) : 0 }, () => add('application'));
  for (const a of apps) {
    for (const s of some(services, 0.15).slice(0, 4)) edges.push(partOfEdge({ id: `part_of:${s}-${a}`, source: s, target: a }));
  }
  let flowId = 0;
  function flow(source: string, target: string): Flow {
    flowId += 1;
    return {
      id: flowId, source, target, direction: 'uni', protocol: 'tcp', protocol_label: 'tcp', port: null, status: 'active',
      status_label: 'Active', data_description: '', description: '', hop_count: 0, url: '/x/',
    };
  }
  for (const l of links) if (services.length) edges.push(flowEdge(flow(pick(services), l), undefined, 0));
  for (let i = 0, n = int(0, services.length * 1.5); i < n && services.length > 1; i++) {
    const a = pick(services);
    const b = pick(services);
    if (a !== b) edges.push(flowEdge(flow(a, b), undefined, 0));
  }

  // Groups of many shapes
  const groups: CanvasNode[] = [];
  const parentOf = new Map<string, string>();
  const group = (memberIds: string[], inside?: string) => {
    const free = memberIds.filter((m) => !parentOf.has(m));
    if (!free.length) return null;
    const gid = groupNodeId(`g${groups.length + 1}`);
    groups.push({
      id: gid, type: 'group', position: { x: int(0, 3000), y: int(0, 3000) }, width: 300, height: 300, style: { width: 300, height: 300 },
      data: { kind: 'group', clientKey: `g${groups.length + 1}`, dbId: groups.length + 1, name: `G${groups.length + 1}`, color: '607d8b' },
      ...(inside ? { parentId: inside } : {}),
    } as CanvasNode);
    for (const m of free) parentOf.set(m, gid);
    return gid;
  };
  const kids = (host: string) => vms.filter((v) => hostOfVm.get(v) === host);
  for (let i = 0, n = int(0, 5); i < n; i++) {
    switch (int(0, 7)) {
      case 0: { const h = pick(hosts); group([h, ...kids(h)]); break; } // a host with its VMs
      case 1: group(some(hosts, 0.5)); break; // a rack of hosts
      case 2: group(some(services, 0.2)); break; // services of different hosts
      case 3: group([...routers, ...switches]); break; // the network only
      case 4: group([...prefixes, ...vlans]); break; // networks only
      case 5: { // nested: outer with hosts, inner with one host and its VMs
        const outer = group(some(hosts, 0.6));
        const h = hosts.find((x) => parentOf.get(x) === outer);
        if (outer && h) {
          const inner = groupNodeId(`g${groups.length + 1}`);
          groups.push({
            id: inner, type: 'group', position: { x: 10, y: 10 }, width: 200, height: 200, style: { width: 200, height: 200 },
            data: { kind: 'group', clientKey: `g${groups.length + 1}`, dbId: groups.length + 1, name: 'inner', color: '607d8b' },
            parentId: outer,
          } as CanvasNode);
          parentOf.set(h, inner);
          for (const v of kids(h)) if (!parentOf.has(v)) parentOf.set(v, inner);
        }
        break;
      }
      case 6: group([...some(hosts, 0.3), ...some(switches, 0.5), ...some(prefixes, 0.5)]); break; // mixed
      default: group([...some(vms, 0.3), ...some(apps, 0.5)]); // VMs of several hosts and applications
    }
  }
  const nodes = [...groups, ...objects.map((n) => (parentOf.has(n.id) ? { ...n, parentId: parentOf.get(n.id), position: { x: 30, y: 60 } } : n))];
  return { nodes, edges };
}

const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

function problems(nodes: CanvasNode[]): string[] {
  const boxes = absolute(nodes);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const within = (id: string, gid: string): boolean => {
    for (let p = byId.get(id)?.parentId; p; p = byId.get(p)?.parentId) if (p === gid) return true;
    return false;
  };
  const out: string[] = [];
  const leaves = nodes.filter((n) => n.type !== 'group');
  const groups = nodes.filter((n) => n.type === 'group' && nodes.some((m) => m.parentId === n.id));
  for (let i = 0; i < leaves.length; i++) {
    for (let j = i + 1; j < leaves.length; j++) {
      if (overlap(boxes.get(leaves[i].id)!, boxes.get(leaves[j].id)!)) out.push(`${leaves[i].id} / ${leaves[j].id}`);
    }
  }
  for (const g of groups) {
    for (const n of leaves) {
      const inG = within(n.id, g.id);
      const box = boxes.get(n.id)!;
      const gb = boxes.get(g.id)!;
      if (inG && !(box.x >= gb.x - 0.5 && box.y >= gb.y - 0.5 && box.x + box.width <= gb.x + gb.width + 0.5
        && box.y + box.height <= gb.y + gb.height + 0.5)) out.push(`${n.id} outside ${g.id}`);
      if (!inG && overlap(box, gb)) out.push(`${n.id} inside foreign ${g.id}`);
    }
    for (const h of groups) {
      if (g.id >= h.id || within(g.id, h.id) || within(h.id, g.id)) continue;
      if (overlap(boxes.get(g.id)!, boxes.get(h.id)!)) out.push(`${g.id} overlaps ${h.id}`);
    }
  }
  return out;
}

/** Extent across the flow: not more than every box one after the other, with generous gaps and group padding. */
function extentOk(nodes: CanvasNode[], direction: 'RIGHT' | 'DOWN') {
  const boxes = [...absolute(nodes).values()];
  const objects = nodes.filter((n) => n.type === 'object').map((n) => absolute(nodes).get(n.id)!);
  const groups = nodes.filter((n) => n.type === 'group').length;
  const across = direction === 'RIGHT'
    ? Math.max(...boxes.map((b) => b.y + b.height)) - Math.min(...boxes.map((b) => b.y))
    : Math.max(...boxes.map((b) => b.x + b.width)) - Math.min(...boxes.map((b) => b.x));
  const sum = objects.reduce((s, b) => s + (direction === 'RIGHT' ? b.height : b.width) + 60, 0) + groups * 200;
  return { across, limit: sum };
}

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

describe('auto layout on random canvases', () => {
  it.each(SEEDS)('seed %i: groups apart, members inside, no overlaps, bounded extent', async (seed) => {
    const { nodes, edges } = randomCanvas(seed);
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const result = await autoLayout(nodes, edges, 10, { direction });
      expect(problems(result.nodes), `${direction}`).toEqual([]);
      const { across, limit } = extentOk(result.nodes, direction);
      expect(across, `${direction} extent`).toBeLessThanOrEqual(limit);
    }
  });
});
