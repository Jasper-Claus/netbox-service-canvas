/**
 * Large clusters (#20): a canvas with 300 VMs on 6 hosts of one cluster (plus a service on each VM) must stay usable.
 * Budgets are generous (CI machines are slow); they catch quadratic blow-ups, not small regressions.
 */
import { describe, expect, it } from 'vitest';
import { autoLayout } from './layout';
import {
  buildEdges, computeImpact, impactRole, type CanvasNode,
} from './graph';
import type { GraphEdges, ObjectDescriptor, ObjType } from './types';

const CLUSTER = 'virtualization.cluster:1';
const HOSTS = Array.from({ length: 6 }, (_, i) => `dcim.device:${i + 1}`);
const VMS = Array.from({ length: 300 }, (_, i) => `virtualization.virtualmachine:${i + 1}`);
const SERVICES = VMS.map((_, i) => `ipam.service:${i + 1}`);

function node(key: string, type: ObjType, extra: Partial<ObjectDescriptor> = {}): CanvasNode {
  const id = Number(key.split(':')[1]);
  return {
    id: key, type: 'object', position: { x: 0, y: 0 }, width: 220, height: 64,
    data: { kind: 'object', key, dbId: id, desc: { key, type, id, name: key, url: '/x/', status: null, primary_ip: null, subtitle: '', ...extra } },
  };
}

// Half of the VMs pinned to a host, half only in the cluster
const pinned = (i: number) => (i % 2 === 0 ? HOSTS[i % HOSTS.length] : null);
const graphEdges: GraphEdges = {
  runs_on: [
    ...VMS.flatMap((vm, i) => (pinned(i) ? [{ id: `runs_on:${vm}`, source: vm, target: pinned(i)! }] : [])),
    ...SERVICES.map((s, i) => ({ id: `runs_on:${s}`, source: s, target: VMS[i] })),
  ],
  part_of: [],
  flows: [],
  in_cluster: [
    ...HOSTS.map((h) => ({ id: `in_cluster:${h}`, source: h, target: CLUSTER })),
    ...VMS.filter((_, i) => !pinned(i)).map((vm) => ({ id: `in_cluster:${vm}`, source: vm, target: CLUSTER })),
  ],
  clusters: [{ key: CLUSTER, present: true, hosts: HOSTS, vms: VMS, floating: VMS.filter((_, i) => !pinned(i)) }],
};
const nodes: CanvasNode[] = [
  node(CLUSTER, 'cluster'),
  ...HOSTS.map((h) => node(h, 'device')),
  ...VMS.map((vm, i) => node(vm, 'virtualmachine', { host_key: pinned(i), cluster_key: CLUSTER })),
  ...SERVICES.map((s) => node(s, 'service')),
];

describe('large cluster (300 VMs)', () => {
  it('impact analysis is fast and correct', () => {
    const start = performance.now();
    const one = computeImpact(HOSTS[0], graphEdges);
    const all = computeImpact(HOSTS, graphEdges);
    const ms = performance.now() - start;
    expect(impactRole(one, VMS[0])).toBe('direct'); // pinned to host 1
    expect(impactRole(one, VMS[1])).toBe('degraded'); // only in the cluster
    expect(impactRole(all, VMS[1])).toBe('direct');
    expect(impactRole(all, SERVICES[1])).toBe('direct');
    expect(ms).toBeLessThan(1000);
  });

  it('auto layout finishes in time', async () => {
    const edges = buildEdges(graphEdges, new Set(nodes.map((n) => n.id)));
    const start = performance.now();
    const result = await autoLayout(nodes, edges, 10, { direction: 'DOWN' });
    const ms = performance.now() - start;
    expect(result.nodes.length).toBe(nodes.length);
    expect(ms).toBeLessThan(15000);
  }, 30000);
});
