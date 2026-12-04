import { describe, expect, it } from 'vitest';
import { elementId, hashSeed, sceneFromCanvas, toExcalidraw, type SceneBox } from './excalidraw';
import type { CanvasEdge, CanvasNode } from './graph';

const boxA: SceneBox = { id: 'dcim.device:1', kind: 'object', x: 0, y: 0, width: 220, height: 64, title: 'gw01', lines: ['Device'] };
const boxB: SceneBox = { id: 'virtualization.virtualmachine:2', kind: 'object', x: 400, y: 100, width: 220, height: 64, title: 'sub05' };
const group: SceneBox = { id: 'group:g1', kind: 'group', x: -20, y: -40, width: 700, height: 260, title: 'CHS', stroke: '#2196f3' };

describe('excalidraw export', () => {
  it('builds valid ids and stable seeds', () => {
    expect(elementId('box', 'dcim.device:1')).toBe('box-dcim_device_1');
    expect(hashSeed('a')).toBe(hashSeed('a'));
    expect(hashSeed('a')).not.toBe(hashSeed('b'));
  });

  it('draws boxes with bound text and arrows bound at both ends', () => {
    const scene = toExcalidraw([boxA, boxB, group], [
      { id: 'flow:7', source: boxA.id, target: boxB.id, label: 'UDP 2427', points: [{ x: 300, y: 32 }] },
      { id: 'flow:8', source: boxA.id, target: 'missing:1' },
    ]);
    expect(scene.type).toBe('excalidraw');
    // The group is drawn first so it stays behind the boxes
    expect(scene.elements[0].id).toBe('box-group_g1');
    const rectA = scene.elements.find((e) => e.id === 'box-dcim_device_1')!;
    const rectB = scene.elements.find((e) => e.id === 'box-virtualization_virtualmachine_2')!;
    const text = scene.elements.find((e) => e.id === 'text-dcim_device_1')!;
    expect(text.containerId).toBe(rectA.id);
    expect(text.text).toBe('gw01\nDevice');
    const arrows = scene.elements.filter((e) => e.type === 'arrow');
    expect(arrows).toHaveLength(1); // the line to a missing box is skipped
    const arrow = arrows[0];
    // Leaves A on the side facing the bend point, passes it, enters B at the point facing the bend point (top left)
    expect([arrow.x, arrow.y]).toEqual([220, 32]);
    expect(arrow.points).toEqual([[0, 0], [80, 0], [235, 68]]); // top-left point of B (a quarter of its width)
    expect(arrow.startBinding).toMatchObject({ elementId: rectA.id });
    expect(arrow.endBinding).toMatchObject({ elementId: rectB.id });
    expect(rectA.boundElements).toEqual([{ id: 'text-dcim_device_1', type: 'text' }, { id: arrow.id, type: 'arrow' }]);
    expect(rectB.boundElements).toEqual([{ id: 'text-virtualization_virtualmachine_2', type: 'text' }, { id: arrow.id, type: 'arrow' }]);
    const label = scene.elements.find((e) => e.id === 'linelabel-flow_7')!;
    expect(label.containerId).toBe(arrow.id);
    expect(arrow.boundElements).toEqual([{ id: label.id, type: 'text' }]);
  });

  it('converts the editor nodes and edges', () => {
    const nodes = [
      { id: 'group:g1', type: 'group', position: { x: 100, y: 100 }, width: 500, height: 300, data: { kind: 'group', clientKey: 'g1', dbId: 1, name: 'CHS', color: '2196f3' } },
      {
        id: 'dcim.device:1', type: 'object', parentId: 'group:g1', position: { x: 20, y: 40 },
        data: { kind: 'object', key: 'dcim.device:1', dbId: 2, desc: {
          key: 'dcim.device:1', type: 'device', id: 1, name: 'gw01', url: '/dcim/devices/1/',
          status: { value: 'active', label: 'Active', color: 'green' }, primary_ip: '10.0.0.1', subtitle: 'Voice Gateway',
        } },
      },
      { id: 'note:n1', type: 'note', position: { x: 0, y: 0 }, width: 220, height: 140, data: { kind: 'note', clientKey: 'n1', dbId: 3, text: 'hello', color: 'fff3bf' } },
    ] as unknown as CanvasNode[];
    const edges = [
      { id: 'runs_on:x', source: 'ipam.service:1', target: 'dcim.device:1', data: { kind: 'runs_on', runsOn: {} } },
    ] as unknown as CanvasEdge[];
    const { boxes, lines } = sceneFromCanvas(nodes, edges, 'https://netbox.example.com');
    const device = boxes.find((b) => b.id === 'dcim.device:1')!;
    expect([device.x, device.y]).toEqual([120, 140]); // absolute: group position + own position
    expect(device.lines).toEqual(['Device', '10.0.0.1', 'Voice Gateway']);
    expect(device.link).toBe('https://netbox.example.com/dcim/devices/1/');
    expect(boxes.find((b) => b.id === 'group:g1')!.stroke).toBe('#2196f3');
    expect(boxes.find((b) => b.id === 'note:n1')!.background).toBe('#fff3bf');
    expect(lines[0]).toMatchObject({ dashed: true, color: '#868e96' });
  });
});
