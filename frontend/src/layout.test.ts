import { describe, expect, it } from 'vitest';
import { applyRoutes, layerOf } from './layout';
import { buildEdges, cableEdge, flowEdge, parseKey, portalEdge, runsOnEdge, styleKeyOf, type CanvasNode } from './graph';
import type { EdgeStyles, Flow, ObjectDescriptor, ObjType } from './types';

function obj(key: string, type: ObjType, extra: Partial<ObjectDescriptor> = {}): CanvasNode {
  const desc: ObjectDescriptor = {
    key, type, id: parseKey(key)!.id, name: key, url: '/x/', status: null, primary_ip: null, subtitle: '', ...extra,
  };
  return { id: key, type: 'object', position: { x: 0, y: 0 }, data: { kind: 'object', key, dbId: 1, desc } };
}

function flow(id: number, source: string, target: string): Flow {
  return {
    id, source, target, direction: 'uni', protocol: 'tcp', protocol_label: 'TCP', port: null, status: 'active',
    status_label: 'Active', data_description: '', description: '', hop_count: 0, url: '/x/',
  };
}

describe('layers', () => {
  it('orders the object types from the physical layer to the applications', () => {
    const order = [
      layerOf(obj('circuits.circuit:1', 'circuit')),
      layerOf(obj('dcim.device:1', 'device', { icon: 'mdi-router' })),
      layerOf(obj('ipam.prefix:1', 'prefix')),
      layerOf(obj('dcim.device:2', 'device', { icon: 'mdi-server' })),
      layerOf(obj('virtualization.virtualmachine:1', 'virtualmachine')),
      layerOf(obj('ipam.service:1', 'service')),
      layerOf(obj('netbox_service_canvas.application:1', 'application')),
      layerOf(obj('netbox_service_canvas.canvas:1', 'canvas')),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
    expect(layerOf(obj('ipam.vlan:1', 'vlan'))).toBe(layerOf(obj('ipam.prefix:1', 'prefix')));
  });

  it('counts a device cabled to two or more devices as network device, whatever its icon', () => {
    const sw = obj('dcim.device:9', 'device', { icon: 'mdi-server' });
    const server = layerOf(sw);
    const peers = new Map([['dcim.device:9', new Set(['dcim.device:1', 'dcim.device:2'])]]);
    expect(layerOf(sw, peers)).toBeLessThan(server);
    expect(layerOf(sw, new Map([['dcim.device:9', new Set(['dcim.device:1'])]]))).toBe(server);
  });
});

describe('edge style keys', () => {
  it('uses the connection id for connections and portals and the edge id for derived lines', () => {
    const f = flow(7, 'a:1', 'b:2');
    expect(styleKeyOf(flowEdge(f))).toBe('7');
    expect(styleKeyOf(portalEdge({ id: 'portal:7', source: 'a:1', target: 'c:3', far_name: 'x', flow: f } as never))).toBe('7');
    expect(styleKeyOf(runsOnEdge({ id: 'runs_on:ipam.service:1', source: 'ipam.service:1', target: 'dcim.device:1' })))
      .toBe('runs_on:ipam.service:1');
    expect(styleKeyOf(cableEdge({
      id: 'cable:1-2', source: 'dcim.device:1', target: 'dcim.device:2', interfaces: [], cable_ids: [], active: true, patched: false,
    }))).toBe('cable:1-2');
  });

  it('draws derived lines with the link edge along their stored route', () => {
    const edges = buildEdges(
      { runs_on: [{ id: 'runs_on:ipam.service:1', source: 'ipam.service:1', target: 'dcim.device:1' }], part_of: [], flows: [] },
      new Set(['ipam.service:1', 'dcim.device:1']),
      { showRunsOn: true },
      { 'runs_on:ipam.service:1': { points: [{ x: 10, y: 20 }, { x: 10, y: 40 }], from: 'left', to: 'right' } },
    );
    expect(edges[0].type).toBe('link');
    expect(edges[0].data).toMatchObject({ points: [{ x: 10, y: 20 }, { x: 10, y: 40 }], from: 'left', to: 'right' });
  });
});

describe('applying layout routes to the stored styles', () => {
  const f1 = flowEdge(flow(1, 'a:1', 'b:2'));
  const f2 = flowEdge(flow(2, 'b:2', 'c:3'));
  const f3 = flowEdge(flow(3, 'c:3', 'd:4'));
  const cable = { ...cableEdge({
    id: 'cable:1-2', source: 'a:1', target: 'b:2', interfaces: [], cable_ids: [], active: true, patched: false,
  }) };
  const route = { points: [{ x: 100, y: 10 }, { x: 100, y: 50 }], from: 'right' as const, to: 'left' as const };

  it('stores routes as step lines and keeps colour and animation', () => {
    const styles: EdgeStyles = { 1: { points: [{ x: 5, y: 5 }], color: 'd63939', animate: true, line: 'curved' } };
    const next = applyRoutes(styles, [f1, cable], { routes: { 'flow:1': route, 'cable:1-2': route }, moved: new Set(['a:1']) }, true);
    expect(next['1']).toEqual({ points: route.points, from: 'right', to: 'left', color: 'd63939', animate: true, line: 'step' });
    expect(next['cable:1-2']).toEqual({ points: route.points, from: 'right', to: 'left' });
  });

  it('drops bend points and fixed sides of lines touching a moved box without a new route, keeps the rest', () => {
    const styles: EdgeStyles = {
      2: { points: [{ x: 5, y: 5 }], from: 'top-left', color: '2fb344' },
      3: { points: [{ x: 7, y: 7 }], to: 'bottom-left' },
    };
    const next = applyRoutes(styles, [f2, f3], { routes: {}, moved: new Set(['b:2']) }, false);
    expect(next['2']).toEqual({ points: [], color: '2fb344' });
    // untouched: neither end moved
    expect(next['3']).toEqual(styles[3]);
  });

  it('removes stale routes of derived lines after a full layout, but not after a selection layout', () => {
    const styles: EdgeStyles = { 'runs_on:ipam.service:9': { points: [{ x: 1, y: 1 }] } };
    expect(applyRoutes(styles, [], { routes: {}, moved: new Set() }, true)).toEqual({});
    expect(applyRoutes(styles, [], { routes: {}, moved: new Set() }, false)).toEqual(styles);
  });
});
