import { describe, expect, it } from 'vitest';
import {
  applySaveResult,
  buildEdges,
  buildNodes,
  cableLabel,
  computeImpact,
  diffLayout,
  findGroupAt,
  EDGE_FRONT, flowEdge,
  flowLabel,
  impactRole,
  rankSpof,
  isNetworkKey,
  LABEL_TO_TYPE,
  makeKey,
  parseKey,
  placeNew,
  reparent,
  snap,
  snapshotFromNodes,
  collapseGroups,
  COLLAPSED_GROUP_HEIGHT,
  sortParentsFirst,
  type CanvasNode,
} from './graph';
import { runsOnPair } from './components/ConnectDialog';
import { nodeIcon, nodeTypeLabel } from './components/ObjectNode';
import { searchObjects } from './components/CanvasSearch';
import {
  addHandles, bezierPoint, halfway, lineGeometry, pointAlong, polylinePath, smoothPath, stepPoints, stepTiming,
} from './components/FlowEdge';
import type { Flow, GraphResponse, ObjectDescriptor } from './types';
import { parsePorts, slugify } from './util';
import { guessProtocol } from './choices';

function desc(key: string, type: ObjectDescriptor['type'], extra: Partial<ObjectDescriptor> = {}): ObjectDescriptor {
  const parsed = parseKey(key)!;
  return { key, type, id: parsed.id, name: key, url: '/x/', status: null, primary_ip: null, subtitle: '', ...extra };
}

const flow: Flow = {
  id: 7,
  source: 'ipam.service:1',
  target: 'ipam.service:2',
  direction: 'uni',
  protocol: 'https',
  protocol_label: 'HTTPS',
  port: 443,
  status: 'active',
  status_label: 'Active',
  data_description: 'Metriken',
  description: '',
  hop_count: 0,
  url: '/plugins/service-canvas/connections/7/',
};

const graph: GraphResponse = {
  canvas: 1,
  grid_size: 10,
  groups: [{ id: 3, name: 'Rack', color: '2196f3', x: 100, y: 100, width: 400, height: 300 }],
  notes: [],
  nodes: [
    { id: 11, object_type: 'dcim.device', object_id: 1, x: 0, y: 0, width: null, height: null, group: null },
    { id: 12, object_type: 'ipam.service', object_id: 1, x: 20, y: 60, width: null, height: null, group: 3 },
    { id: 13, object_type: 'ipam.service', object_id: 2, x: 600, y: 0, width: null, height: null, group: null },
  ],
  objects: {
    'dcim.device:1': desc('dcim.device:1', 'device'),
    'ipam.service:1': desc('ipam.service:1', 'service', {
      service: { protocol: 'tcp', protocol_label: 'TCP', ports: [443], parent_key: 'dcim.device:1', parent_type: 'dcim.device', parent_name: 'rick' },
    }),
    'ipam.service:2': desc('ipam.service:2', 'service'),
  },
  edges: {
    runs_on: [{ id: 'runs_on:ipam.service:1', source: 'ipam.service:1', target: 'dcim.device:1' }],
    part_of: [],
    flows: [flow],
  },
};

describe('keys', () => {
  it('round-trips keys', () => {
    expect(makeKey('ipam.service', 12)).toBe('ipam.service:12');
    expect(parseKey('ipam.service:12')).toEqual({ label: 'ipam.service', id: 12 });
    expect(parseKey('garbage')).toBeNull();
    expect(parseKey('ipam.service:x')).toBeNull();
    expect(parseKey('ipam.service:0')).toBeNull();
  });
});

describe('snap', () => {
  it('snaps to the grid', () => {
    expect(snap(14, 10)).toBe(10);
    expect(snap(15, 10)).toBe(20);
    expect(snap(-14, 10)).toBe(-10);
    expect(snap(1.234, 0)).toBe(1.23);
  });
});

describe('buildNodes / buildEdges', () => {
  it('creates group and object nodes with parent relations', () => {
    const nodes = buildNodes(graph, 10);
    expect(nodes).toHaveLength(4);
    const svc = nodes.find((n) => n.id === 'ipam.service:1')!;
    expect(svc.parentId).toBe('group:db-3');
    expect(sortParentsFirst(nodes)[0].type).toBe('group');
  });

  it('only shows edges between present nodes', () => {
    const all = new Set(['dcim.device:1', 'ipam.service:1', 'ipam.service:2']);
    expect(buildEdges(graph.edges, all)).toHaveLength(2);
    expect(buildEdges(graph.edges, all, { showRunsOn: false })).toHaveLength(1);
    expect(buildEdges(graph.edges, new Set(['ipam.service:1']))).toHaveLength(0);
  });

  it('styles flows by status and direction', () => {
    expect(flowLabel(flow)).toBe('HTTPS 443 · Metriken');
    const e = flowEdge(flow);
    expect(e.markerStart).toBeUndefined();
    expect(e.markerEnd).toBeDefined();
    const bi = flowEdge({ ...flow, direction: 'bi', status: 'planned' });
    expect(bi.markerStart).toBeDefined();
    expect(bi.style?.strokeDasharray).toBe('6 4');
  });

  it('applies the per-canvas line style (bend points, color)', () => {
    const e = flowEdge(flow, { points: [{ x: 10, y: 20 }], color: 'ae3ec9' });
    expect(e.type).toBe('flow');
    expect(e.style?.stroke).toBe('#ae3ec9');
    expect(e.data).toMatchObject({ kind: 'flow', points: [{ x: 10, y: 20 }], color: 'ae3ec9' });
    const plain = buildEdges(graph.edges, new Set(['dcim.device:1', 'ipam.service:1', 'ipam.service:2']), undefined, {});
    const plainFlow = plain.find((x) => x.data?.kind === 'flow')!;
    expect(plainFlow.data).toMatchObject({ points: [] });
  });

  it('draws a smooth line through the bend points', () => {
    expect(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBe('M 0,0 C 1.6666666666666667,0 8.333333333333334,0 10,0');
    const path = smoothPath([{ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }]);
    expect(path.match(/C /g)).toHaveLength(2);
    expect(path.endsWith('100,0')).toBe(true);
    expect(halfway([{ x: 0, y: 0 }, { x: 100, y: 0 }])).toEqual({ x: 50, y: 0 });
    expect(halfway([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }])).toEqual({ x: 10, y: 10 });
  });

  it('draws connection lines in front of the boxes', () => {
    expect(flowEdge(flow).zIndex).toBe(EDGE_FRONT);
  });

  it('numbers message path steps and gives each its own time slot', () => {
    expect(flowEdge(flow, { points: [], step: 2 }).label).toBe('2. HTTPS 443 · Metriken');
    const one = stepTiming(1, 2);
    const two = stepTiming(2, 2);
    expect(one.dur).toBeCloseTo(3.5);
    expect(one.start).toBeCloseTo(0.0001);
    expect(one.end).toBeCloseTo(two.start);
    expect(two.end).toBeLessThan(1);
  });

  it('animates lines: dashes one way, a pulse for two-way, never for disabled', () => {
    const uni = flowEdge(flow, { points: [], animate: true });
    expect(uni.className).toContain('nsc-edge-animate');
    expect(uni.style?.strokeDasharray).toBe('8 4');
    expect(flowEdge({ ...flow, direction: 'bi' }, { points: [], animate: true }).className).toContain('nsc-edge-pulse');
    const off = flowEdge({ ...flow, status: 'disabled' }, { points: [], animate: true });
    expect(off.className).not.toMatch(/nsc-edge-(animate|pulse)/);
    expect(flowEdge(flow).className).not.toMatch(/nsc-edge-(animate|pulse)/);
  });

  it('passes the line shape of the per-canvas style to the edge', () => {
    expect(flowEdge(flow, { points: [], line: 'step' }).data).toMatchObject({ line: 'step' });
    expect(flowEdge(flow).data).toMatchObject({ line: undefined });
  });

  it('draws straight and step lines', () => {
    const fallback = { curved: ['CURVE', 1, 2] as [string, number, number], step: ['STEP', 3, 4] as [string, number, number] };
    const ends = [{ x: 0, y: 0 }, { x: 100, y: 50 }];
    expect(polylinePath(ends)).toBe('M 0,0 L 100,50');
    expect(lineGeometry('straight', ends, false, fallback)).toEqual({
      path: 'M 0,0 L 100,50', label: { x: 50, y: 25 }, guide: ends,
    });
    // Without bend points curves and steps use React Flow's paths (they respect the handle sides)
    expect(lineGeometry('curved', ends, false, fallback)).toMatchObject({ path: 'CURVE', label: { x: 1, y: 2 } });
    expect(lineGeometry('step', ends, false, fallback)).toMatchObject({ path: 'STEP', label: { x: 3, y: 4 } });
    // With bend points a step line runs horizontally to the middle, vertically, then horizontally
    expect(stepPoints([{ x: 0, y: 0 }, { x: 100, y: 50 }])).toEqual([
      { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 50 },
    ]);
    // Points already on one horizontal or vertical line get no extra corner
    expect(stepPoints([{ x: 0, y: 0 }, { x: 0, y: 40 }, { x: 60, y: 40 }])).toHaveLength(3);
    const step = lineGeometry('step', [{ x: 0, y: 0 }, { x: 40, y: 40 }, { x: 80, y: 0 }], true, fallback);
    expect(step.path.startsWith('M 0,0 L 20,0 L 20,40 L 40,40')).toBe(true);
    expect(step.path).not.toContain('C ');
    expect(lineGeometry('curved', [{ x: 0, y: 0 }, { x: 40, y: 40 }, { x: 80, y: 0 }], true, fallback).path)
      .toContain('C ');
    expect(pointAlong([{ x: 0, y: 0 }, { x: 100, y: 0 }], 0.25)).toEqual({ x: 25, y: 0 });
  });

  it('places the add handles away from the label', () => {
    const bezier = 'M0,0 C50,0 50,100 100,100';
    expect(bezierPoint(bezier, 0.5)).toEqual({ x: 50, y: 50 });
    const ends = [{ x: 0, y: 0 }, { x: 100, y: 100 }];
    // Straight-ish line without points: two handles on the curve, none on the label in the middle
    const plain = addHandles(ends, [], bezier, { x: 50, y: 50 }, 40);
    expect(plain.map((h) => h.index)).toEqual([0, 0]);
    expect(plain[0].at).toEqual(bezierPoint(bezier, 0.25));
    expect(plain[1].at).toEqual(bezierPoint(bezier, 0.75));
    // With a point: one handle per segment, the one under the label moves aside
    const all = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    const bent = addHandles(all, [{ x: 100, y: 0 }], bezier, { x: 50, y: 0 }, 40);
    expect(bent).toEqual([
      { index: 0, at: { x: 25, y: 0 } },
      { index: 1, at: { x: 100, y: 50 } },
    ]);
  });
});

describe('layout diff', () => {
  const base = buildNodes(graph, 10);
  const saved = snapshotFromNodes(base, 10);

  it('returns null when nothing changed', () => {
    expect(diffLayout(saved, snapshotFromNodes(base, 10))).toBeNull();
  });

  it('only sends moved nodes', () => {
    const moved = base.map((n) => (n.id === 'dcim.device:1' ? { ...n, position: { x: 50, y: 0 } } : n));
    const payload = diffLayout(saved, snapshotFromNodes(moved, 10))!;
    expect(payload.nodes).toEqual([{ id: 11, x: 50, y: 0, group: null }]);
    expect(payload.groups).toEqual([]);
  });

  it('ignores sub-grid jitter', () => {
    const jitter = base.map((n) => (n.id === 'dcim.device:1' ? { ...n, position: { x: 2, y: -3 } } : n));
    expect(diffLayout(saved, snapshotFromNodes(jitter, 10))).toBeNull();
  });

  it('handles new nodes, new groups and deletions', () => {
    const newNode: CanvasNode = {
      id: 'virtualization.virtualmachine:5',
      type: 'object',
      position: { x: 10, y: 10 },
      parentId: 'group:new-a',
      data: { kind: 'object', key: 'virtualization.virtualmachine:5', dbId: null, desc: null },
    };
    const newGroup: CanvasNode = {
      id: 'group:new-a',
      type: 'group',
      position: { x: 800, y: 0 },
      width: 300,
      height: 200,
      data: { kind: 'group', clientKey: 'new-a', dbId: null, name: 'Neu', color: '607d8b' },
    };
    const current = [...base.filter((n) => n.id !== 'ipam.service:2' && n.id !== 'group:db-3'), newGroup, newNode]
      // service:1 lost its group (deleted) -> becomes top level
      .map((n) => (n.id === 'ipam.service:1' ? { ...n, parentId: undefined, position: { x: 120, y: 160 } } : n));
    const snapshot = snapshotFromNodes(current, 10);
    const payload = diffLayout(saved, snapshot)!;
    expect(payload.deleted_nodes).toEqual([13]);
    expect(payload.deleted_groups).toEqual([3]);
    expect(payload.groups).toEqual([{ key: 'new-a', name: 'Neu', color: '607d8b', x: 800, y: 0, width: 300, height: 200, collapsed: false }]);
    expect(payload.nodes).toContainEqual({ id: 12, x: 120, y: 160, group: null });
    expect(payload.nodes).toContainEqual({
      object_type: 'virtualization.virtualmachine', object_id: 5, x: 10, y: 10, group_key: 'new-a',
    });

    const after = applySaveResult(snapshot, { 'new-a': 9 }, { 'virtualization.virtualmachine:5': 20 });
    expect(after.groups['new-a'].dbId).toBe(9);
    expect(after.nodes['virtualization.virtualmachine:5'].dbId).toBe(20);
    // Once IDs are known and nothing moved, there is nothing left to save
    const withIds = current.map((n) => {
      if (n.id === 'group:new-a') return { ...n, data: { ...n.data, dbId: 9 } } as CanvasNode;
      if (n.id === 'virtualization.virtualmachine:5') return { ...n, data: { ...n.data, dbId: 20 } } as CanvasNode;
      return n;
    });
    expect(diffLayout(after, snapshotFromNodes(withIds, 10))).toBeNull();
  });
});

describe('node size', () => {
  const graph = {
    canvas: 1, grid_size: 10, groups: [], notes: [], objects: {}, edges: { runs_on: [], part_of: [], flows: [] },
    nodes: [
      { id: 1, object_type: 'dcim.device', object_id: 1, x: 0, y: 0, width: 300, height: 120, group: null },
      { id: 2, object_type: 'dcim.device', object_id: 2, x: 400, y: 0, width: null, height: null, group: null },
    ],
  } as GraphResponse;

  it('keeps stored sizes and sends only changed ones', () => {
    const nodes = buildNodes(graph, 10);
    const sized = nodes.find((n) => n.id === 'dcim.device:1')!;
    expect([sized.width, sized.height]).toEqual([300, 120]);
    expect(nodes.find((n) => n.id === 'dcim.device:2')!.width).toBeUndefined();
    const saved = snapshotFromNodes(nodes, 10);
    expect(saved.nodes['dcim.device:1']).toMatchObject({ width: 300, height: 120 });
    expect(saved.nodes['dcim.device:2']).toMatchObject({ width: null, height: null });
    // Resize node 2, reset node 1
    const changed = nodes.map((n) => {
      if (n.id === 'dcim.device:2') return { ...n, width: 260, height: 90 };
      if (n.id === 'dcim.device:1') return { ...n, width: undefined, height: undefined, style: undefined };
      return n;
    });
    const payload = diffLayout(saved, snapshotFromNodes(changed, 10))!;
    expect(payload.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 2, width: 260, height: 90 }),
      expect.objectContaining({ id: 1, width: null, height: null }),
    ]));
  });
});

describe('grouping', () => {
  it('reparents while keeping the absolute position', () => {
    const nodes = sortParentsFirst(buildNodes(graph, 10));
    const out = reparent(nodes, 'ipam.service:1', null);
    const svc = out.find((n) => n.id === 'ipam.service:1')!;
    expect(svc.parentId).toBeUndefined();
    expect(svc.position).toEqual({ x: 120, y: 160 });
    const back = reparent(out, 'ipam.service:1', 'group:db-3');
    expect(back.find((n) => n.id === 'ipam.service:1')!.position).toEqual({ x: 20, y: 60 });
  });

  it('finds the group under a node', () => {
    const nodes = buildNodes(graph, 10);
    expect(findGroupAt(nodes, { x: 200, y: 200, width: 100, height: 40 })?.id).toBe('group:db-3');
    expect(findGroupAt(nodes, { x: 900, y: 900, width: 100, height: 40 })).toBeNull();
  });
});

describe('placeNew', () => {
  it('places services below their parent and other objects in a new row', () => {
    const nodes = buildNodes(graph, 10).filter((n) => n.id === 'dcim.device:1');
    const descriptors = {
      'ipam.service:9': desc('ipam.service:9', 'service', {
        service: { protocol: 'tcp', protocol_label: 'TCP', ports: [22], parent_key: 'dcim.device:1', parent_type: 'dcim.device', parent_name: 'rick' },
      }),
      'dcim.device:2': desc('dcim.device:2', 'device'),
    };
    const pos = placeNew(nodes, ['ipam.service:9', 'dcim.device:2'], descriptors, 10);
    expect(pos['ipam.service:9'].y).toBeGreaterThan(0);
    expect(pos['dcim.device:2'].y).toBeGreaterThan(0);
    expect(Math.abs(pos['ipam.service:9'].x % 10)).toBe(0);
  });
});

describe('runsOnPair', () => {
  it('detects service/host pairs in both directions', () => {
    const s = desc('ipam.service:1', 'service');
    const h = desc('dcim.device:1', 'device');
    expect(runsOnPair(s, h)?.host.key).toBe('dcim.device:1');
    expect(runsOnPair(h, s)?.service.key).toBe('ipam.service:1');
    expect(runsOnPair(s, s)).toBeNull();
    expect(runsOnPair(h, h)).toBeNull();
  });
});

describe('util', () => {
  it('parses port lists', () => {
    expect(parsePorts('80, 443')).toEqual([80, 443]);
    expect(parsePorts('8000-8002 22')).toEqual([22, 8000, 8001, 8002]);
    expect(parsePorts('0')).toBeNull();
    expect(parsePorts('70000')).toBeNull();
    expect(parsePorts('abc')).toBeNull();
    expect(parsePorts('')).toBeNull();
  });

  it('slugifies names', () => {
    expect(slugify('Homelab Übersicht!')).toBe('homelab-bersicht');
    expect(slugify('***')).toBe('canvas');
  });
});

describe('applications', () => {
  const APP = 'netbox_service_canvas.application:4';
  const edges = {
    ...graph.edges,
    part_of: [{ id: `part_of:ipam.service:1:${APP}`, source: 'ipam.service:1', target: APP }],
  };

  it('shows part-of edges together with runs-on edges', () => {
    const all = new Set(['dcim.device:1', 'ipam.service:1', 'ipam.service:2', APP]);
    const built = buildEdges(edges, all);
    expect(built.map((e) => e.data?.kind).sort()).toEqual(['flow', 'part_of', 'runs_on']);
    expect(built.find((e) => e.data?.kind === 'part_of')!.className).toBe('nsc-edge-part-of');
    expect(buildEdges(edges, all, { showRunsOn: false })).toHaveLength(1);
  });

  it('keys applications by their plugin label', () => {
    expect(parseKey(APP)).toEqual({ label: 'netbox_service_canvas.application', id: 4 });
  });
});

describe('notes', () => {
  const withNote: GraphResponse = {
    ...graph,
    notes: [{ id: 5, text: 'Wartung Fr.', color: 'ffe082', x: 400, y: 400, width: 220, height: 140 }],
  };
  const base = buildNodes(withNote, 10);
  const saved = snapshotFromNodes(base, 10);

  it('builds note nodes', () => {
    const note = base.find((n) => n.id === 'note:db-5')!;
    expect(note.type).toBe('note');
    expect(saved.notes['db-5'].text).toBe('Wartung Fr.');
    expect(diffLayout(saved, snapshotFromNodes(base, 10))).toBeNull();
  });

  it('sends changed, new and deleted notes', () => {
    const edited = base.map((n) => (n.id === 'note:db-5' && n.type === 'note'
      ? { ...n, data: { ...n.data, text: 'Neu' } }
      : n)) as CanvasNode[];
    const payload = diffLayout(saved, snapshotFromNodes(edited, 10))!;
    expect(payload.notes).toEqual([{ id: 5, text: 'Neu', color: 'ffe082', x: 400, y: 400, width: 220, height: 140 }]);

    const added: CanvasNode = {
      id: 'note:new-n', type: 'note', position: { x: 0, y: 0 }, width: 200, height: 100,
      data: { kind: 'note', clientKey: 'new-n', dbId: null, text: '', color: 'c8e6c9' },
    };
    const current = [...base.filter((n) => n.id !== 'note:db-5'), added];
    const snapshot = snapshotFromNodes(current, 10);
    const p2 = diffLayout(saved, snapshot)!;
    expect(p2.deleted_notes).toEqual([5]);
    expect(p2.notes).toEqual([{ key: 'new-n', text: '', color: 'c8e6c9', x: 0, y: 0, width: 200, height: 100 }]);

    const after = applySaveResult(snapshot, {}, {}, { 'new-n': 8 });
    expect(after.notes['new-n'].dbId).toBe(8);
  });
});

describe('impact analysis', () => {
  const APP = 'netbox_service_canvas.application:4';
  const edges = {
    runs_on: [
      { id: 'r1', source: 'ipam.service:1', target: 'dcim.device:1' },
      { id: 'r2', source: 'ipam.service:3', target: 'dcim.device:2' },
    ],
    part_of: [{ id: 'p1', source: 'ipam.service:1', target: APP }],
    flows: [
      // service 2 sends data to service 1 -> depends on it
      { ...flow, id: 1, source: 'ipam.service:2', target: 'ipam.service:1' },
      // service 3 depends on service 2 (transitive)
      { ...flow, id: 2, source: 'ipam.service:3', target: 'ipam.service:2' },
      // disabled flows are ignored
      { ...flow, id: 3, source: 'ipam.service:9', target: 'ipam.service:1', status: 'disabled' as const },
    ],
  };

  it('propagates host failure to services, applications and dependents', () => {
    const impact = computeImpact('dcim.device:1', edges);
    expect([...impact.direct].sort()).toEqual([APP, 'ipam.service:1'].sort());
    expect([...impact.indirect].sort()).toEqual(['ipam.service:2', 'ipam.service:3']);
    expect([...impact.flows].sort()).toEqual([1, 2]);
    expect(impactRole(impact, 'dcim.device:1')).toBe('root');
    expect(impactRole(impact, 'ipam.service:1')).toBe('direct');
    expect(impactRole(impact, 'ipam.service:3')).toBe('indirect');
    expect(impactRole(impact, 'dcim.device:2')).toBe('none');
    expect(impactRole(impact, 'ipam.service:9')).toBe('none');
    expect(impactRole(null, 'x')).toBeUndefined();
  });

  it('combines several failures in one scenario', () => {
    const impact = computeImpact(['dcim.device:1', 'dcim.device:2'], edges);
    expect([...impact.roots].sort()).toEqual(['dcim.device:1', 'dcim.device:2']);
    expect(impactRole(impact, 'dcim.device:2')).toBe('root');
    expect(impact.direct.has('ipam.service:3')).toBe(true);
    // service 3 failed structurally, so it is not listed as indirect as well
    expect(impact.indirect.has('ipam.service:3')).toBe(false);
    expect(impact.indirect.has('ipam.service:2')).toBe(true);
    // a root that also depends on another root stays a root
    const both = computeImpact(['ipam.service:1', 'ipam.service:2'], edges);
    expect(impactRole(both, 'ipam.service:2')).toBe('root');
    expect(both.indirect.has('ipam.service:2')).toBe(false);
  });

  it('ranks single points of failure by affected objects', () => {
    const ranking = rankSpof(['dcim.device:1', 'dcim.device:2', 'ipam.service:3', 'ipam.service:9'], edges);
    expect(ranking[0].key).toBe('dcim.device:1');
    expect(ranking[0].total).toBe(4);
    expect(ranking.map((r) => r.key)).not.toContain('ipam.service:3');
    expect(rankSpof(['dcim.device:1', 'dcim.device:2'], edges, 1)).toHaveLength(1);
  });

  it('weights the SPOF ranking by criticality', () => {
    // Without criticality the score is the number of affected objects
    expect(rankSpof(['dcim.device:1'], edges)[0].score).toBe(4);
    // A critical application counts 5 for every failure that takes it down
    const crit = (k: string) => (k === APP ? 'high' : undefined);
    const ranking = rankSpof(['dcim.device:1', 'dcim.device:2'], edges, 10, crit);
    expect(ranking[0]).toMatchObject({ key: 'dcim.device:1', total: 4, score: 8, critical: 1 });
    expect(ranking[1]).toMatchObject({ key: 'dcim.device:2', score: 1, critical: 0 });
    // Sorted by score, not by count
    const weighted = rankSpof(['dcim.device:2', 'ipam.service:2'], { ...edges, flows: edges.flows.slice(1) }, 10,
      (k) => (k === 'ipam.service:3' ? 'medium' : undefined));
    expect(weighted.every((r) => r.score === 2)).toBe(true);
  });

  it('treats bidirectional flows as dependencies both ways', () => {
    const bi = { ...edges, flows: [{ ...flow, id: 5, source: 'ipam.service:1', target: 'ipam.service:2', direction: 'bi' as const }] };
    const impact = computeImpact('ipam.service:2', bi);
    expect(impact.indirect.has('ipam.service:1')).toBe(true);
    // ... and the application of service 1 is NOT structurally failed, it only loses a dependency of its service
    expect(impact.direct.size).toBe(0);
  });

  it('cascades from a hypervisor to its VMs, their services and applications', () => {
    const VM = 'virtualization.virtualmachine:7';
    const hosted = {
      runs_on: [
        { id: `runs_on:${VM}`, source: VM, target: 'dcim.device:1' },
        { id: 'r1', source: 'ipam.service:1', target: VM },
      ],
      part_of: [{ id: 'p1', source: 'ipam.service:1', target: APP }],
      flows: [{ ...flow, id: 1, source: 'ipam.service:2', target: 'ipam.service:1' }],
    };
    const impact = computeImpact('dcim.device:1', hosted);
    expect([...impact.direct].sort()).toEqual([APP, 'ipam.service:1', VM].sort());
    expect([...impact.indirect]).toEqual(['ipam.service:2']);
    // A failing VM does not take its host down
    expect(computeImpact(VM, hosted).direct.has('dcim.device:1')).toBe(false);
  });

  it('marks targets behind a failed reverse proxy as unreachable', () => {
    const PROXY = 'ipam.service:10';
    const PROXY2 = 'ipam.service:11';
    const proxied = {
      runs_on: [{ id: 'r1', source: PROXY, target: 'dcim.device:9' }],
      part_of: [{ id: 'p1', source: 'ipam.service:1', target: APP }],
      flows: [
        // traefik -> paperless / traefik -> second proxy -> grafana
        { ...flow, id: 1, source: PROXY, target: 'ipam.service:1', kind: 'proxy' as const },
        { ...flow, id: 2, source: PROXY, target: PROXY2, kind: 'proxy' as const },
        { ...flow, id: 3, source: PROXY2, target: 'ipam.service:3', kind: 'proxy' as const },
        // paperless uses postgres: unaffected by the proxy
        { ...flow, id: 4, source: 'ipam.service:1', target: 'ipam.service:5' },
      ],
    };
    const impact = computeImpact('dcim.device:9', proxied);
    expect([...impact.direct]).toEqual([PROXY]);
    expect([...impact.unreachable].sort()).toEqual([APP, 'ipam.service:1', PROXY2, 'ipam.service:3'].sort());
    expect(impact.indirect.size).toBe(0);
    expect([...impact.flows].sort()).toEqual([1, 2, 3]);
    expect(impactRole(impact, 'ipam.service:1')).toBe('unreachable');
    expect(impactRole(impact, 'ipam.service:5')).toBe('none');
    // A failing backend does not affect its proxy
    expect(computeImpact('ipam.service:1', proxied).indirect.has(PROXY)).toBe(false);
  });

  it('breaks connections whose hop fails', () => {
    const viaHop = {
      runs_on: [],
      part_of: [],
      flows: [
        { ...flow, id: 1, source: 'ipam.service:2', target: 'ipam.service:1', hop_keys: ['ipam.service:7'] },
        { ...flow, id: 2, source: 'ipam.service:7', target: 'ipam.service:3', kind: 'proxy' as const, hop_keys: ['dcim.device:4'] },
      ],
    };
    const hopFails = computeImpact('ipam.service:7', viaHop);
    expect([...hopFails.indirect]).toEqual(['ipam.service:2']);
    expect(hopFails.flows.has(1)).toBe(true);
    // A failing hop of a proxy connection makes its target unreachable
    expect([...computeImpact('dcim.device:4', viaHop).unreachable]).toEqual(['ipam.service:3']);
  });
});

describe('networks', () => {
  const VLAN = 'ipam.vlan:3';
  const P24 = 'ipam.prefix:59';
  const PRIV = 'ipam.prefix:4';
  const VM1 = 'virtualization.virtualmachine:1';
  const VM2 = 'virtualization.virtualmachine:2';
  const edges = {
    runs_on: [{ id: 'r1', source: 'ipam.service:1', target: VM1 }],
    part_of: [],
    flows: [{ ...flow, id: 1, source: 'ipam.service:2', target: 'ipam.service:9', hop_keys: [P24] }],
    member_of: [
      { id: 'm1', source: VM1, target: P24 },
      { id: 'm2', source: VM2, target: P24 },
      { id: 'm3', source: VM2, target: PRIV },
      { id: 'm4', source: P24, target: VLAN },
    ],
  };

  it('shows member-of edges with the structure edges', () => {
    const present = new Set([VM1, P24, VLAN]);
    const ids = (showRunsOn: boolean) => buildEdges(edges, present, { showRunsOn }).map((e) => e.id).sort();
    expect(ids(true)).toEqual(['m1', 'm4']);
    expect(ids(false)).toEqual([]);
  });

  it('makes members unreachable once all their networks failed', () => {
    const impact = computeImpact(VLAN, edges);
    expect([...impact.direct]).toEqual([P24]);
    // VM1 is only in the /24 (and so is the service running on it); VM2 still has the private network
    expect([...impact.unreachable].sort()).toEqual(['ipam.service:1', VM1].sort());
    expect(impactRole(impact, VM2)).toBe('none');
    // Connections through the network break
    expect(impact.flows.has(1)).toBe(true);
    expect(impact.indirect.has('ipam.service:2')).toBe(true);
  });

  it('does not let a failing member affect its network', () => {
    const impact = computeImpact(VM1, edges);
    expect(impactRole(impact, P24)).toBe('none');
    expect(impactRole(impact, VLAN)).toBe('none');
  });

  describe('overlay networks', () => {
    const HOME = 'ipam.prefix:10';
    const TAIL = 'ipam.prefix:11';
    const SRV = 'dcim.device:20';
    const LAPTOP = 'dcim.device:21';
    const overlay = {
      runs_on: [{ id: 'r1', source: 'ipam.service:5', target: SRV }],
      part_of: [],
      flows: [{ ...flow, id: 7, source: 'ipam.service:6', target: 'ipam.service:5', hop_keys: [TAIL] }],
      member_of: [
        { id: 'o1', source: SRV, target: HOME },
        { id: 'o2', source: SRV, target: TAIL, overlay: true },
        { id: 'o3', source: LAPTOP, target: TAIL, overlay: true },
      ],
    };

    it('is no redundant path when the network below fails', () => {
      const impact = computeImpact(HOME, overlay);
      expect(impactRole(impact, SRV)).toBe('unreachable');
      expect(impactRole(impact, 'ipam.service:5')).toBe('unreachable');
      expect(impactRole(impact, LAPTOP)).toBe('none');
    });

    it('leaves members with another network reachable when the overlay fails', () => {
      const impact = computeImpact(TAIL, overlay);
      expect(impactRole(impact, SRV)).toBe('none');
      // Members only in the overlay are cut off, connections through it break
      expect(impactRole(impact, LAPTOP)).toBe('unreachable');
      expect(impact.flows.has(7)).toBe(true);
      expect(impact.indirect.has('ipam.service:6')).toBe(true);
    });

    it('counts as a normal network without the overlay flag', () => {
      const plain = { ...overlay, member_of: overlay.member_of.map(({ overlay: _, ...m }) => m) };
      expect(impactRole(computeImpact(HOME, plain), SRV)).toBe('none');
    });
  });

  it('keys prefixes and VLANs by their NetBox label', () => {
    expect(LABEL_TO_TYPE['ipam.prefix']).toBe('prefix');
    expect(LABEL_TO_TYPE['ipam.vlan']).toBe('vlan');
    expect(isNetworkKey(P24)).toBe(true);
    expect(isNetworkKey(VM1)).toBe(false);
  });
});

describe('canvas links', () => {
  it('draws connections to objects on a linked canvas to the canvas node', () => {
    const LINK = 'netbox_service_canvas.canvas:2';
    const edges = {
      runs_on: [], part_of: [], flows: [],
      portals: [{
        id: 'portal:9', source: 'dcim.device:1', target: LINK, far_key: 'dcim.device:7', far_name: 'dcrsub05',
        flow: { ...flow, id: 9, source: 'dcim.device:1', target: 'dcim.device:7', protocol: 'mgcp', protocol_label: 'MGCP', port: 2427, data_description: '' },
      }],
    };
    const [edge] = buildEdges(edges, new Set(['dcim.device:1', LINK]), { showRunsOn: false });
    expect(edge.target).toBe(LINK);
    expect(edge.label).toBe('↗ dcrsub05 · MGCP 2427');
    expect(buildEdges(edges, new Set(['dcim.device:1']), { showRunsOn: true })).toEqual([]);
    expect(LABEL_TO_TYPE['netbox_service_canvas.canvas']).toBe('canvas');
  });
});

describe('redundancy and links in impact', () => {
  const GW = 'dcim.device:1';
  const [A, B, C] = ['virtualization.virtualmachine:7', 'virtualization.virtualmachine:8', 'virtualization.virtualmachine:9'];
  const mgcp = (id: number, target: string, group = 'MGCP') => ({ ...flow, id, source: GW, target, redundancy_group: group });

  it('only affects the source when every connection of a group is broken', () => {
    const edges = { runs_on: [], part_of: [], flows: [mgcp(1, A), mgcp(2, B), mgcp(3, C)] };
    const one = computeImpact(A, edges);
    expect(one.indirect.has(GW)).toBe(false);
    expect(one.flows.has(1)).toBe(true); // the broken line is still shown
    // Without the group, one failing call agent affects the gateway
    const ungrouped = { ...edges, flows: edges.flows.map((f) => ({ ...f, redundancy_group: '' })) };
    expect(computeImpact(A, ungrouped).indirect.has(GW)).toBe(true);
  });

  it('counts disabled alternatives as unavailable', () => {
    const edges = { runs_on: [], part_of: [], flows: [mgcp(1, A), { ...mgcp(2, B), status: 'disabled' as const }] };
    expect(computeImpact(A, edges).indirect.has(GW)).toBe(true);
  });

  it('keeps a target behind redundant proxies reachable while one works', () => {
    const [VIP1, VIP2, APP] = ['ipam.ipaddress:1', 'ipam.ipaddress:2', 'virtualization.virtualmachine:5'];
    const proxied = (id: number, src: string) => ({ ...flow, id, source: src, target: APP, kind: 'proxy' as const, redundancy_group: 'VIP' });
    const edges = { runs_on: [], part_of: [], flows: [proxied(1, VIP1), proxied(2, VIP2)] };
    expect(computeImpact(VIP1, edges).unreachable.has(APP)).toBe(false);
    const both = { ...edges, runs_on: [{ id: 'r1', source: VIP1, target: 'dcim.device:3' }, { id: 'r2', source: VIP2, target: 'dcim.device:3' }] };
    expect(computeImpact('dcim.device:3', both).unreachable.has(APP)).toBe(true);
  });

  it('analyses a linked canvas and marks link nodes', () => {
    const LINK = 'netbox_service_canvas.canvas:2';
    const portal = (id: number, far: string) => ({
      id: `portal:${id}`, source: GW, target: LINK, far_key: far, far_name: far, flow: mgcp(id, far, ''),
    });
    const edges = { runs_on: [], part_of: [], flows: [], portals: [portal(1, A)] };
    // "Everything on the linked canvas fails"
    const linkDown = computeImpact(LINK, edges);
    expect(linkDown.indirect.has(GW)).toBe(true);
    expect(linkDown.flows.has(1)).toBe(true);
    expect(impactRole(linkDown, LINK)).toBe('root');
    // A gateway failure makes nothing on the far side fail (it only uses them), so the link stays unaffected
    expect(impactRole(computeImpact(GW, edges), LINK)).toBe('none');
    // But a far object that depends on something here marks the link node
    const reverse = { ...edges, portals: [{ ...portal(2, A), flow: { ...flow, id: 2, source: A, target: GW } }] };
    expect(impactRole(computeImpact(GW, reverse), LINK)).toBe('indirect');
  });
});

describe('protocol guess', () => {
  it('knows the voice signalling ports', () => {
    expect(guessProtocol(5060, 'udp')).toBe('sip');
    expect(guessProtocol(5061, 'tcp')).toBe('sip');
    expect(guessProtocol(2427, 'udp')).toBe('mgcp');
    expect(guessProtocol(2000, 'tcp')).toBe('tcp');
  });
});

describe('VIPs and circuits', () => {
  const VM = 'virtualization.virtualmachine:1';
  const VIP = 'ipam.ipaddress:7';
  const CIRCUIT = 'circuits.circuit:3';
  const edges = {
    runs_on: [{ id: `runs_on:${VIP}`, source: VIP, target: VM }],
    part_of: [],
    flows: [
      // The VIP fronts the backend service (load balancer)
      { ...flow, id: 1, source: VIP, target: 'ipam.service:2', kind: 'proxy' as const },
      // A device reaches a site over the circuit
      { ...flow, id: 2, source: 'dcim.device:5', target: 'dcim.device:6', hop_keys: [CIRCUIT] },
    ],
  };

  it('keys IP addresses and circuits by their NetBox label', () => {
    expect(LABEL_TO_TYPE['ipam.ipaddress']).toBe('ipaddress');
    expect(LABEL_TO_TYPE['circuits.circuit']).toBe('circuit');
  });

  it('fails a VIP with its load balancer and makes the backends unreachable', () => {
    const impact = computeImpact(VM, edges);
    expect([...impact.direct]).toEqual([VIP]);
    expect([...impact.unreachable]).toEqual(['ipam.service:2']);
  });

  it('breaks connections through a failed circuit', () => {
    const impact = computeImpact(CIRCUIT, edges);
    expect(impact.flows.has(2)).toBe(true);
    expect(impact.indirect.has('dcim.device:5')).toBe(true);
  });

  it('labels VIPs as such', () => {
    const vip = desc(VIP, 'ipaddress', { ip: { role: 'vip', role_label: 'VIP', dns_name: '', vrf: null, vrf_id: null, interface: '' } });
    expect(nodeTypeLabel(vip)).toBe('VIP');
    expect(nodeIcon(vip)).toBe('mdi-scale-balance');
    expect(nodeTypeLabel(desc(CIRCUIT, 'circuit'))).toBe('Circuit');
  });
});

describe('canvas search', () => {
  const obj = (key: string, name: string, extra: Partial<ObjectDescriptor> = {}): ObjectDescriptor => ({
    key, type: 'service', id: 1, name, url: '', status: null, primary_ip: null, subtitle: '', ...extra,
  });
  const objects = [
    obj('ipam.service:1', 'postgres', { subtitle: 'TCP 5432', service: { protocol: 'tcp', protocol_label: 'TCP', ports: [5432], parent_key: 'x', parent_type: 'vm', parent_name: 'db-vm' } }),
    obj('ipam.service:2', 'paperless'),
    obj('dcim.device:1', 'pve1', { type: 'device', primary_ip: '10.0.0.5/24' }),
    obj('netbox_service_canvas.application:1', 'PostgreSQL', { type: 'application' }),
    obj('ipam.service:3', 'grafana-postgres-exporter'),
  ];
  const names = (q: string) => searchObjects(objects, q).map((d) => d.name);

  it('ranks names that start with the query first', () => {
    expect(names('post')).toEqual(['postgres', 'PostgreSQL', 'grafana-postgres-exporter']);
    expect(names('PAPER')).toEqual(['paperless']);
  });

  it('finds objects by host, IP and port, and needs every word to match', () => {
    expect(names('db-vm')).toEqual(['postgres']);
    expect(names('10.0.0')).toEqual(['pve1']);
    expect(names('5432')).toEqual(['postgres']);
    expect(names('postgres db-vm')).toEqual(['postgres']);
    expect(names('nothing here')).toEqual([]);
    expect(names('   ')).toEqual([]);
  });
});

describe('physical layer (cables)', () => {
  const SW = 'dcim.device:10';
  const SRV1 = 'dcim.device:11';
  const SRV2 = 'dcim.device:12';
  const ROUTER = 'dcim.device:13';
  const VM = 'virtualization.virtualmachine:5';
  const SVC = 'ipam.service:20';
  const APP = 'netbox_service_canvas.application:9';
  const cable = (source: string, target: string, interfaces: [string, string][] = [['eth0', 'port1']]) => ({
    id: `cable:${source}-${target}`, source, target, interfaces, cable_ids: [1], active: true, patched: false,
  });
  const edges = {
    runs_on: [
      { id: 'r1', source: VM, target: SRV1 },
      { id: 'r2', source: SVC, target: VM },
    ],
    part_of: [{ id: 'p1', source: SVC, target: APP }],
    flows: [],
    // srv1 only hangs on the switch, srv2 on the switch and the router
    cables: [cable(SRV1, SW), cable(SRV2, SW), cable(SRV2, ROUTER), cable(SW, ROUTER)],
  };

  it('labels cables with their interfaces', () => {
    expect(cableLabel(cable(SRV1, SW))).toBe('eth0 ↔ port1');
    expect(cableLabel(cable(SRV1, SW, [['eth0', 'port1'], ['eth1', 'port2']]))).toBe('eth0 ↔ port1 +1');
  });

  it('builds cable edges and hides them on request', () => {
    const present = new Set([SW, SRV1]);
    const shown = buildEdges(edges, present, { showRunsOn: true });
    expect(shown.filter((e) => e.data?.kind === 'cable').map((e) => e.id)).toEqual([`cable:${SRV1}-${SW}`]);
    const hidden = buildEdges(edges, present, { showRunsOn: true, showCables: false });
    expect(hidden.some((e) => e.data?.kind === 'cable')).toBe(false);
  });

  it('makes devices behind a failed switch unreachable, with everything on them', () => {
    const impact = computeImpact(SW, edges);
    expect([...impact.unreachable].sort()).toEqual([APP, SRV1, SVC, VM].sort());
    // srv2 still has a cable to the router, the router to srv2
    expect(impactRole(impact, SRV2)).toBe('none');
    expect(impactRole(impact, ROUTER)).toBe('none');
  });

  it('draws wireless links dotted, next to a cable, and follows them in the impact analysis', () => {
    const wlan = { ...cable(ROUTER, SRV1), id: 'wireless:11-13', cable_ids: [], wireless: true, wireless_ids: [4], ssids: ['Home'] };
    const both = { runs_on: [], part_of: [], flows: [], cables: [cable(ROUTER, SRV1), wlan] };
    const route = { points: [{ x: 1, y: 2 }] };
    const lines = buildEdges(both, new Set([ROUTER, SRV1]), { showRunsOn: true }, { [wlan.id]: route });
    expect(lines.map((e) => e.id)).toEqual([`cable:${ROUTER}-${SRV1}`, wlan.id]);
    expect(lines[0].style?.strokeDasharray).toBeUndefined();
    expect(lines[1].className).toContain('nsc-edge-wireless');
    expect(lines[1].style?.strokeDasharray).toBeTruthy();
    expect(lines[1].data).toMatchObject({ points: route.points });
    expect([...computeImpact(ROUTER, { ...both, cables: [wlan] }).unreachable]).toEqual([SRV1]);
  });

  it('does not take the switch down when a server fails', () => {
    const impact = computeImpact(SRV1, edges);
    expect(impact.unreachable.size).toBe(0);
    expect([...impact.direct].sort()).toEqual([SVC, VM, APP].sort());
  });
});

describe('DNS records', () => {
  const ALIAS = 'netbox_vitalqip.dnsrecord:1';
  const VIP1 = 'ipam.ipaddress:1';
  const VIP2 = 'ipam.ipaddress:2';
  const D1 = 'dcim.device:1';
  const D2 = 'dcim.device:2';
  const edges = (vip2Host: string, cables: Array<{ source: string; target: string }> = []) => ({
    runs_on: [
      { id: 'r1', source: VIP1, target: D1 },
      { id: 'r2', source: VIP2, target: vip2Host },
    ],
    part_of: [],
    flows: [],
    cables: cables.map((c, i) => ({
      id: `c${i}`, ...c, interfaces: [] as [string, string][], cable_ids: [], active: true, patched: false,
    })),
    member_of: [
      { id: `resolves_to:${ALIAS}:${VIP1}`, source: ALIAS, target: VIP1 },
      { id: `resolves_to:${ALIAS}:${VIP2}`, source: ALIAS, target: VIP2 },
    ],
  });

  it('maps the label and is no network', () => {
    expect(LABEL_TO_TYPE['netbox_vitalqip.dnsrecord']).toBe('dnsrecord');
    expect(isNetworkKey(ALIAS)).toBe(false);
  });

  it('stays up while one of its VIPs works (GSLB)', () => {
    const impact = computeImpact(D1, edges(D2));
    expect(impactRole(impact, VIP1)).not.toBe('none');
    expect(impactRole(impact, ALIAS)).toBe('none');
  });

  it('is unreachable once all its VIPs failed', () => {
    const impact = computeImpact(D1, edges(D1));
    expect(impact.unreachable.has(ALIAS)).toBe(true);
  });

  it('counts a VIP on an unreachable host as down', () => {
    // D2 is only cabled to D1: it becomes unreachable, and so does VIP2
    const impact = computeImpact(D1, edges(D2, [{ source: D1, target: D2 }]));
    expect(impact.unreachable.has(VIP2)).toBe(true);
    expect(impact.unreachable.has(ALIAS)).toBe(true);
  });

  it('never fails the VIPs when the alias is analysed', () => {
    const impact = computeImpact(ALIAS, edges(D2));
    expect(impactRole(impact, VIP1)).toBe('none');
    expect(impactRole(impact, VIP2)).toBe('none');
  });
});

describe('Endpoints', () => {
  const EP = 'netbox_endpoints.endpoint:1';
  const SW = 'dcim.device:1';
  it('maps the label and is no network', () => {
    expect(LABEL_TO_TYPE['netbox_endpoints.endpoint']).toBe('endpoint');
    expect(isNetworkKey(EP)).toBe(false);
  });
  it('fails with the switch it is plugged into', () => {
    const impact = computeImpact(SW, {
      runs_on: [{ id: `runs_on:${EP}`, source: EP, target: SW }],
      part_of: [], flows: [], cables: [], member_of: [],
    });
    expect(impactRole(impact, EP)).not.toBe('none');
  });
});

describe('clusters (VM -> host -> cluster)', () => {
  const CL = 'virtualization.cluster:1';
  const H1 = 'dcim.device:1';
  const H2 = 'dcim.device:2';
  const SW = 'dcim.device:9';
  const PINNED = 'virtualization.virtualmachine:1';
  const FLOAT = 'virtualization.virtualmachine:2';
  const SVC = 'ipam.service:1';
  const APP = 'netbox_service_canvas.application:1';
  const edges = (present = true, cables: Array<{ source: string; target: string }> = []) => ({
    runs_on: [
      { id: `runs_on:${PINNED}`, source: PINNED, target: H1 },
      { id: `runs_on:${SVC}`, source: SVC, target: FLOAT },
    ],
    part_of: [{ id: `part_of:${SVC}:${APP}`, source: SVC, target: APP }],
    flows: [],
    cables: cables.map((c, i) => ({
      id: `c${i}`, ...c, interfaces: [] as [string, string][], cable_ids: [], active: true, patched: false,
    })),
    member_of: [],
    in_cluster: present
      ? [
        { id: `in_cluster:${H1}`, source: H1, target: CL },
        { id: `in_cluster:${H2}`, source: H2, target: CL },
        { id: `in_cluster:${FLOAT}`, source: FLOAT, target: CL },
      ]
      : [],
    clusters: [{ key: CL, present, hosts: [H1, H2], vms: [PINNED, FLOAT], floating: [FLOAT] }],
  });

  it('maps the label', () => {
    expect(LABEL_TO_TYPE['virtualization.cluster']).toBe('cluster');
  });

  it('draws "in cluster" lines', () => {
    const present = new Set([CL, H1, H2, FLOAT]);
    const drawn = buildEdges(edges(), present).filter((e) => e.data?.kind === 'in_cluster');
    expect(drawn.map((e) => e.id).sort()).toEqual([`in_cluster:${H1}`, `in_cluster:${H2}`, `in_cluster:${FLOAT}`]);
  });

  it('a pinned VM fails with its host, a VM without host only runs degraded', () => {
    const impact = computeImpact(H1, edges());
    expect(impactRole(impact, PINNED)).toBe('direct');
    expect(impactRole(impact, FLOAT)).toBe('degraded');
    expect(impactRole(impact, CL)).toBe('degraded');
    // What runs on a degraded VM is degraded as well, and degraded objects do not count as affected
    expect(impactRole(impact, SVC)).toBe('degraded');
    expect(impactRole(impact, APP)).toBe('degraded');
    expect(impact.direct.has(FLOAT)).toBe(false);
  });

  it('VMs without host fail once all hosts of the cluster failed', () => {
    const impact = computeImpact([H1, H2], edges());
    expect(impactRole(impact, FLOAT)).toBe('direct');
    expect(impactRole(impact, CL)).toBe('direct');
    expect(impactRole(impact, SVC)).toBe('direct');
    expect(impactRole(impact, APP)).toBe('direct');
  });

  it('works when the cluster itself is not on the canvas', () => {
    const one = computeImpact(H1, edges(false));
    expect(impactRole(one, FLOAT)).toBe('degraded');
    expect(one.degraded.has(CL)).toBe(false);
    const all = computeImpact([H1, H2], edges(false));
    expect(impactRole(all, FLOAT)).toBe('direct');
    expect(all.direct.has(CL)).toBe(false);
  });

  it('a failed cluster takes all its VMs down, but not its hosts', () => {
    const impact = computeImpact(CL, edges());
    expect(impactRole(impact, PINNED)).toBe('direct');
    expect(impactRole(impact, FLOAT)).toBe('direct');
    expect(impactRole(impact, H1)).toBe('none');
  });

  it('VMs without host are unreachable when the hosts are failed or unreachable', () => {
    // H2 is only cabled to the switch: switch and H1 down -> H2 unreachable
    const impact = computeImpact([H1, SW], edges(true, [{ source: SW, target: H2 }]));
    expect(impactRole(impact, H2)).toBe('unreachable');
    expect(impactRole(impact, FLOAT)).toBe('unreachable');
  });
});

describe('collapsed groups', () => {
  const graph = {
    canvas: 1,
    grid_size: 10,
    groups: [{ id: 1, name: 'Cluster A', color: '607d8b', x: 0, y: 0, width: 600, height: 400, collapsed: true }],
    nodes: [
      { id: 1, object_type: 'virtualization.virtualmachine', object_id: 1, x: 20, y: 60, width: null, height: null, group: 1 },
      { id: 2, object_type: 'virtualization.virtualmachine', object_id: 2, x: 20, y: 160, width: null, height: null, group: 1 },
      { id: 3, object_type: 'dcim.device', object_id: 1, x: 800, y: 0, width: null, height: null, group: null },
    ],
    objects: {},
    edges: { runs_on: [], part_of: [], flows: [] },
  } as unknown as Parameters<typeof buildNodes>[0];

  it('hides the members and shrinks the box, for display only', () => {
    const nodes = buildNodes(graph, 10);
    const shown = collapseGroups(nodes, (k) => (k === 'virtualization.virtualmachine:2' ? 'direct' : 'none'));
    const group = shown.find((n) => n.type === 'group')!;
    expect(group.height).toBe(COLLAPSED_GROUP_HEIGHT);
    expect(group.data).toMatchObject({ hiddenCount: 2, impact: 'direct' });
    expect(shown.filter((n) => n.hidden).map((n) => n.id).sort())
      .toEqual(['virtualization.virtualmachine:1', 'virtualization.virtualmachine:2']);
    expect(shown.find((n) => n.id === 'dcim.device:1')!.hidden).toBeFalsy();
    // The stored size is unchanged, so the saved layout keeps it
    const snap = snapshotFromNodes(nodes, 10);
    expect(Object.values(snap.groups)[0]).toMatchObject({ height: 400, collapsed: true });
  });

  it('sends the collapsed flag when it changes', () => {
    const nodes = buildNodes(graph, 10);
    const saved = snapshotFromNodes(nodes, 10);
    const current = structuredClone(saved);
    Object.values(current.groups)[0].collapsed = false;
    expect(diffLayout(saved, current)?.groups[0]).toMatchObject({ id: 1, collapsed: false });
  });

  it('nothing is dropped into a collapsed group', () => {
    const nodes = buildNodes(graph, 10);
    expect(findGroupAt(nodes, { x: 100, y: 100, width: 220, height: 64 })).toBeNull();
  });
});
