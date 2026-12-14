import { describe, expect, it } from 'vitest';
import { filterFlows } from './connections';
import { inheritedColor, lineColor, lineGroups } from './lineColors';
import type { EdgeStyles, Flow } from './types';

function flow(id: number, protocol: string, label = protocol.toUpperCase()): Flow {
  return {
    id, source: 'ipam.service:1', target: 'ipam.service:2', direction: 'uni', protocol, protocol_label: label,
    port: null, status: 'active', status_label: 'Active', data_description: '', description: '', hop_count: 0, url: '/x/',
  };
}

const FLOWS = [flow(1, 'http'), flow(2, 'http'), flow(3, 'http'), flow(4, 'ssh'), flow(5, 'tcp')];
const STYLES: EdgeStyles = {
  1: { points: [], color: 'f76707' },
  2: { points: [], color: 'f76707' },
  4: { points: [{ x: 1, y: 2 }] },
};

describe('line colour legend', () => {
  it('groups connections by protocol and colour, largest first', () => {
    const groups = lineGroups(FLOWS, STYLES);
    expect(groups.map((g) => [g.label, g.color, g.flowIds])).toEqual([
      ['HTTP', 'f76707', [1, 2]],
      ['HTTP', '', [3]],
      ['SSH', '', [4]],
      ['TCP', '', [5]],
    ]);
  });

  it('counts a connection once', () => {
    expect(lineGroups([...FLOWS, FLOWS[0]], STYLES)[0].flowIds).toEqual([1, 2]);
  });

  it('reads the colour drawn for a line', () => {
    expect(lineColor(STYLES, 1)).toBe('f76707');
    expect(lineColor(STYLES, 4)).toBe('');
    expect(lineColor(STYLES, 99)).toBe('');
  });

  it('a new line takes the colour every other line of its protocol has', () => {
    const styles: EdgeStyles = { ...STYLES, 3: { points: [], color: 'f76707' } };
    expect(inheritedColor([...FLOWS, flow(6, 'http')], styles, flow(6, 'http'))).toBe('f76707');
    // Mixed colours: none
    expect(inheritedColor([...FLOWS, flow(6, 'http')], STYLES, flow(6, 'http'))).toBe('');
    // No other line of the protocol: none
    expect(inheritedColor([...FLOWS, flow(6, 'udp')], STYLES, flow(6, 'udp'))).toBe('');
  });

  it('filters the connection list by line colour', () => {
    const colorOf = (id: number) => lineColor(STYLES, id);
    const ids = (filter: { protocol?: string; color?: string }) =>
      filterFlows(FLOWS, filter, () => null, colorOf).map((f) => f.id);
    expect(ids({ protocol: 'http', color: 'f76707' })).toEqual([1, 2]);
    expect(ids({ protocol: 'http', color: '' })).toEqual([3]);
    expect(ids({})).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('line colour legend bar', () => {
  it('shows a chip per coloured group with its count, and the coloured networks', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { LineLegend } = await import('./components/LineLegend');
    const html = renderToStaticMarkup(createElement(LineLegend, {
      flows: FLOWS, styles: STYLES, editable: true, onRecolor: () => {}, onShow: () => {}, onSelectNetwork: () => {},
      networks: [{ key: 'ipam.prefix:1', name: '100.64.0.0/10', color: 'ae3ec9', overlay: true }],
    }));
    expect(html).toContain('border-top-color:#f76707');
    expect(html).toMatch(/HTTP<span class="badge[^"]*">2</);
    expect(html).toContain('100.64.0.0/10');
    expect(html).toContain('nsc-legend-net overlay');
    // Uncoloured groups only appear in the "Line colours" box, not as chips
    expect(html).not.toContain('SSH');
  });
});
