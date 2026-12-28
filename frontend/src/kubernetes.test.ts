import { describe, expect, it } from 'vitest';
import { checkData } from './datacheck';
import { type CanvasNode, buildEdges, computeImpact, controlPlaneTolerance, impactRole, placeNew } from './graph';
import { autoLayout } from './layout';
import { COLLAPSE_FROM, scaffoldLayout } from './scaffold';
import type { ClusterMembers, GraphEdges, ObjectDescriptor } from './types';

const CL = 'netbox_custom_objects.table1model:1';
const NATIVE = 'virtualization.cluster:9';
const vm = (n: number) => `virtualization.virtualmachine:${n}`;
const ns = (n: number) => `netbox_custom_objects.table3model:${n}`;
const APP = 'netbox_service_canvas.application:1';
const HV = 'dcim.device:1';

/** Three control plane nodes (VMs 1-3), two workers (VMs 4-5); namespace 1 belongs to an application. */
function edges(extra: Partial<ClusterMembers> = {}, more: Partial<GraphEdges> = {}, others: ClusterMembers[] = []): GraphEdges {
  return {
    runs_on: [],
    part_of: [{ id: `part_of:${ns(1)}:${APP}`, source: ns(1), target: APP }],
    flows: [],
    clusters: [{
      key: CL, present: true, kubernetes: true, hosts: [vm(4), vm(5)], control_plane: [vm(1), vm(2), vm(3)],
      vms: [ns(1), ns(2)], floating: [ns(1), ns(2)], ...extra,
    }, ...others],
    ...more,
  };
}

describe('Kubernetes impact', () => {
  it('one worker down: cluster, namespaces and their applications are degraded, not down', () => {
    const impact = computeImpact(vm(4), edges());
    for (const key of [CL, ns(1), ns(2), APP]) expect(impactRole(impact, key)).toBe('degraded');
    expect(impact.direct.size).toBe(0);
  });

  it('all workers down: namespaces and their applications fail', () => {
    const impact = computeImpact([vm(4), vm(5)], edges());
    for (const key of [CL, ns(1), ns(2), APP]) expect(impactRole(impact, key)).toBe('direct');
  });

  it('the whole cluster down: its namespaces fail, its nodes do not', () => {
    const impact = computeImpact(CL, edges());
    expect(impactRole(impact, ns(1))).toBe('direct');
    expect(impactRole(impact, APP)).toBe('direct');
    expect(impactRole(impact, vm(4))).toBe('none');
  });

  it('one of three control plane nodes down only degrades the cluster', () => {
    const impact = computeImpact(vm(1), edges());
    expect(impactRole(impact, CL)).toBe('degraded');
    expect(impactRole(impact, ns(1))).toBe('none');
  });

  it('without a majority of the control plane the workloads are degraded, never down', () => {
    for (const roots of [[vm(1), vm(2)], [vm(1), vm(2), vm(3)]]) {
      const impact = computeImpact(roots, edges());
      expect(impactRole(impact, CL)).toBe('degraded');
      expect(impactRole(impact, ns(1))).toBe('degraded');
      expect(impactRole(impact, APP)).toBe('degraded');
    }
  });

  it('knows how many control plane nodes may fail', () => {
    expect([0, 1, 2, 3, 4, 5, 7].map(controlPlaneTolerance)).toEqual([0, 0, 0, 1, 1, 2, 3]);
  });

  it('judges the control plane even when no worker is known', () => {
    const impact = computeImpact(vm(1), edges({ hosts: [] , control_plane: [vm(1)] }));
    expect(impactRole(impact, CL)).toBe('degraded');
    expect(impactRole(impact, ns(1))).toBe('degraded');
  });

  it('works when the cluster itself is not on the canvas', () => {
    const one = computeImpact(vm(4), edges({ present: false }));
    expect(impactRole(one, ns(1))).toBe('degraded');
    expect(one.degraded.has(CL)).toBe(false);
    expect(impactRole(computeImpact([vm(4), vm(5)], edges({ present: false })), ns(1))).toBe('direct');
  });

  it('a hypervisor takes its nodes along', () => {
    const runs_on = [4, 5].map((n) => ({ id: `runs_on:${vm(n)}`, source: vm(n), target: HV }));
    expect(impactRole(computeImpact(HV, edges({}, { runs_on })), ns(1))).toBe('direct');
    expect(impactRole(computeImpact(HV, edges({}, { runs_on: runs_on.slice(1) })), ns(1))).toBe('degraded');
  });

  it('a namespace bound to certain nodes only depends on those', () => {
    const pinned: ClusterMembers = {
      key: `pinned:${ns(2)}`, present: false, kubernetes: true, hosts: [vm(5)], control_plane: [], vms: [], floating: [ns(2)],
    };
    const e = edges({ floating: [ns(1)] }, {}, [pinned]);
    expect(impactRole(computeImpact(vm(5), e), ns(2))).toBe('direct');
    expect(impactRole(computeImpact(vm(5), e), ns(1))).toBe('degraded');
    expect(impactRole(computeImpact(vm(4), e), ns(2))).toBe('none');
    expect(impactRole(computeImpact(CL, e), ns(2))).toBe('direct');
  });

  it('follows the cluster it runs on: failed, unreachable and degraded', () => {
    const runs_on = [{ id: `runs_on:${CL}`, source: CL, target: NATIVE }];
    const below: ClusterMembers = { key: NATIVE, present: true, hosts: ['dcim.device:1', 'dcim.device:2'], vms: [], floating: [] };
    const e = edges({ hosts: [], control_plane: [] }, { runs_on }, [below]);
    expect(impactRole(computeImpact(NATIVE, e), ns(1))).toBe('direct');
    expect(impactRole(computeImpact('dcim.device:1', e), ns(1))).toBe('degraded');
    // Both hosts hang on one switch: they, the clusters and the namespaces are unreachable
    const cable = (n: number) => ({
      id: `cable:${n}`, source: 'dcim.device:7', target: `dcim.device:${n}`, interfaces: [] as [string, string][], cable_ids: [], active: true, patched: false,
    });
    const impact = computeImpact('dcim.device:7', { ...e, cables: [cable(1), cable(2)] });
    for (const key of [NATIVE, CL, ns(1), APP]) expect(impactRole(impact, key)).toBe('unreachable');
  });
});

const desc = (key: string, name: string, type: string, extra: Partial<ObjectDescriptor> = {}) =>
  ({ id: 1, url: '', status: null, primary_ip: null, subtitle: '', key, name, type, ...extra } as ObjectDescriptor);

describe('Kubernetes objects in the editor', () => {
  const cluster = desc(CL, 'prod', 'cluster', { cluster: { type: 'K8s cluster', host_count: null, vm_count: null, kubernetes: true } });
  const namespaces = Array.from({ length: COLLAPSE_FROM }, (_, i) => desc(ns(i + 1), `ns-${i + 1}`, 'workload', {
    type_label: 'Namespace', cluster_key: CL,
  }));

  it('draws nodes and namespaces to the cluster', () => {
    const e = edges({}, { in_cluster: [
      { id: `in_cluster:${ns(1)}`, source: ns(1), target: CL }, { id: `k8s_node:${vm(4)}:${CL}`, source: vm(4), target: CL },
    ] });
    const route = { points: [{ x: 1, y: 2 }] };
    const drawn = buildEdges(e, new Set([CL, ns(1), vm(4)]), { showRunsOn: true }, { [`k8s_node:${vm(4)}:${CL}`]: route });
    expect(drawn.map((d) => d.data?.kind)).toEqual(['in_cluster', 'in_cluster']);
    expect((drawn[1].data as { points?: unknown }).points).toEqual(route.points);
  });

  it('the assistant puts the namespaces of a cluster into one group, folded when there are many', () => {
    const place = (list: ObjectDescriptor[]) => scaffoldLayout(
      Object.fromEntries([cluster, ...list].map((o) => [o.key, o])), {}, { x: 0, y: 0 }, 10,
    );
    const many = place(namespaces);
    expect(many.bands).toHaveLength(1);
    expect(many.bands[0]).toMatchObject({ name: 'Namespace · prod', collapsed: true });
    const spots = new Set(Object.values(many.positions).map((p) => `${p.x}|${p.y}`));
    expect(spots.size).toBe(namespaces.length + 1);
    for (const o of namespaces) {
      const p = many.positions[o.key];
      const b = many.bands[0];
      expect(p.x >= b.x && p.y >= b.y && p.x + 220 <= b.x + b.width && p.y + 64 <= b.y + b.height).toBe(true);
    }
    expect(place(namespaces.slice(0, 3)).bands[0].collapsed).toBe(false);
  });

  it('"Add missing" wraps namespaces into rows', () => {
    const list = Object.fromEntries(namespaces.map((o) => [o.key, o]));
    const spots = Object.values(placeNew([], Object.keys(list), list, 10));
    expect(new Set(spots.map((p) => p.y)).size).toBe(3);
    expect(new Set(spots.map((p) => `${p.x}|${p.y}`)).size).toBe(namespaces.length);
  });

  it('auto layout downwards stacks the namespaces under their cluster', async () => {
    const list = [cluster, ...namespaces];
    const nodes = list.map((o, i) => ({
      id: o.key, type: 'object', position: { x: i * 10, y: 0 }, data: { kind: 'object', key: o.key, desc: o },
    } as unknown as CanvasNode));
    const e = edges({}, { in_cluster: namespaces.map((o) => ({ id: `in_cluster:${o.key}`, source: o.key, target: CL })) });
    const drawn = buildEdges(e, new Set(list.map((o) => o.key)), { showRunsOn: true }, {});
    const result = await autoLayout(nodes, drawn, 10, { direction: 'DOWN' });
    const spots = result.nodes.filter((n) => n.id !== CL).map((n) => n.position);
    expect(new Set(spots.map((p) => p.x)).size).toBe(Math.ceil(namespaces.length / 6));
    expect(new Set(spots.map((p) => `${p.x}|${p.y}`)).size).toBe(namespaces.length);
  });

  it('checks for clusters without nodes and namespaces without a cluster', () => {
    const app = desc(APP, 'shop', 'application', { application: { version: '', web_url: '', description: '', service_keys: [] } });
    const rules = (objects: ObjectDescriptor[], e: GraphEdges) => checkData(objects, e).map((i) => i.rule).sort();
    const all = [cluster, namespaces[0], app];
    expect(rules(all, edges())).toEqual([]);
    expect(rules(all, { runs_on: [], part_of: [], flows: [], clusters: [] })).toEqual(['app-empty', 'k8s-no-nodes', 'workload-alone']);
    const inCluster = { ...app, application: { ...app.application!, cluster: { id: 9, name: 'k8s' } } };
    expect(rules([inCluster], { runs_on: [], part_of: [], flows: [] })).toEqual([]);
  });
});
