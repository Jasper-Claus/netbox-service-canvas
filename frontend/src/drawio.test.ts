import { describe, expect, it } from 'vitest';
import { toDrawio, xmlAttr } from './drawio';
import type { SceneBox, SceneLine } from './excalidraw';

const boxes: SceneBox[] = [
  { id: 'g', kind: 'group', x: -20, y: -20, width: 600, height: 200, title: 'Rack & Co' },
  { id: 'a', kind: 'object', x: 0, y: 0, width: 200, height: 60, title: 'web<1>', lines: ['Service', 'TCP 443'],
    background: '#fff3bf', stroke: '#2fb344', link: 'https://netbox/ipam/services/1/' },
  { id: 'b', kind: 'object', x: 400, y: 0, width: 200, height: 60, title: 'db' },
  { id: 'n', kind: 'note', x: 0, y: 300, width: 200, height: 80, title: 'line 1\nline 2', background: '#ffe082' },
];
const lines: SceneLine[] = [
  { id: 'l1', source: 'a', target: 'b', label: 'TCP 5432', color: '#d63939', arrows: 'both', points: [{ x: 300, y: 100 }] },
  { id: 'l2', source: 'a', target: 'missing' },
];

describe('draw.io export', () => {
  const xml = toDrawio(boxes, lines, 'My "canvas"');

  it('is a draw.io file with the canvas as its page', () => {
    expect(xml.startsWith('<?xml')).toBe(true);
    expect(xml).toContain('<mxfile host="netbox-service-canvas"');
    expect(xml).toContain('name="My &quot;canvas&quot;"');
  });

  it('draws groups first, boxes with links, notes and escaped labels', () => {
    expect(xml.indexOf('Rack &amp;amp; Co')).toBeLessThan(xml.indexOf('web'));
    expect(xml).toContain('<UserObject id="b2" label="&lt;b&gt;web&amp;lt;1&amp;gt;&lt;/b&gt;');
    expect(xml).toContain('link="https://netbox/ipam/services/1/"');
    expect(xml).toContain('shape=note');
    expect(xml).toContain('line 1&lt;br&gt;line 2');
  });

  it('connects lines to their boxes with arrows, bend points and the canvas line ends', () => {
    expect(xml).toContain('source="b2" target="b3"');
    expect(xml).toContain('startArrow=classic');
    expect(xml).toContain('<mxPoint x="300" y="100"/>');
    expect(xml).toMatch(/exitX=\d/);
    expect(xml).not.toContain('missing');
    expect((xml.match(/edge="1"/g) ?? []).length).toBe(1);
  });

  it('escapes attribute text', () => {
    expect(xmlAttr('a"b<c>&\n')).toBe('a&quot;b&lt;c&gt;&amp;&#10;');
  });
});

