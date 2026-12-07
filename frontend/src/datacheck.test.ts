import { describe, expect, it } from 'vitest';
import { checkData } from './datacheck';
import { DE } from './i18n.de';
import type { Flow, ObjectDescriptor } from './types';

const base = { id: 1, url: '', status: null, primary_ip: null, subtitle: '' };
const host = (key: string, name: string) => ({ ...base, key, name, type: 'virtualmachine' } as ObjectDescriptor);
const svc = (key: string, name: string, parent: string, ports: number[], protocol = 'tcp') => ({
  ...base, key, name, type: 'service',
  service: { protocol, protocol_label: '', ports, parent_key: parent, parent_type: 'virtualmachine', parent_name: parent },
} as ObjectDescriptor);
const flow = (id: number, source: string, target: string, extra: Partial<Flow> = {}) => ({
  id, source, target, direction: 'uni', protocol: 'tcp', protocol_label: 'TCP', port: null, status: 'active',
  status_label: '', data_description: '', description: '', hop_count: 0, kind: 'uses', url: '', ...extra,
} as Flow);

const VM = 'virtualization.virtualmachine:1';
const objects = [
  host(VM, 'jerry'),
  svc('ipam.service:1', 'traefik', VM, [443]),
  svc('ipam.service:2', 'grafana', 'virtualization.virtualmachine:2', [3000]),
  svc('ipam.service:3', 'postgres', 'virtualization.virtualmachine:2', [5432]),
  svc('ipam.service:4', 'lonely', 'virtualization.virtualmachine:2', [22]),
  { ...base, key: 'netbox_service_canvas.application:1', name: 'Empty', type: 'application',
    application: { version: '', web_url: '', description: '', service_keys: [] } } as ObjectDescriptor,
  host('virtualization.virtualmachine:2', 'morty'),
];
const edges = {
  runs_on: [], part_of: [],
  flows: [
    flow(1, 'ipam.service:1', VM),                                     // service -> own host
    flow(2, 'ipam.service:1', 'ipam.service:2', { port: 3000 }),       // proxy marked uses
    flow(3, 'ipam.service:2', 'ipam.service:3'),                       // no port
    flow(4, 'ipam.service:2', 'ipam.service:3'),                       // duplicate of 3
    flow(5, 'ipam.service:3', 'ipam.service:2'),                       // reverse of 3
    flow(6, 'ipam.service:1', 'virtualization.virtualmachine:2', { port: 5432 }), // to host, service exists
    flow(7, 'ipam.service:1', 'virtualization.virtualmachine:2', { kind: 'proxy', port: 80 }), // proxy to host
  ],
};

describe('data check', () => {
  const issues = checkData(objects, edges);
  const rules = (id: number) => issues.filter((i) => i.flowId === id).map((i) => i.rule);

  it('finds the typical mistakes', () => {
    expect(rules(1)).toEqual(['self-host']);
    expect(rules(2)).toEqual(['proxy-kind']);
    expect(rules(3)).toEqual(['no-port']);
    expect(rules(4)).toEqual(['duplicate']);
    expect(rules(5)).toContain('reverse');
    expect(rules(6)).toEqual(['to-host']);
    expect(rules(7)).toEqual(['proxy-host']);
    expect(issues.find((i) => i.rule === 'app-empty')?.keys).toEqual(['netbox_service_canvas.application:1']);
    expect(issues.find((i) => i.rule === 'svc-alone')?.keys).toEqual(['ipam.service:4']);
  });

  it('offers fixes', () => {
    expect(issues.find((i) => i.rule === 'to-host')?.fix?.action)
      .toEqual({ type: 'update', flowId: 6, data: { target_type: 'ipam.service', target_id: 3 } });
    expect(issues.find((i) => i.rule === 'reverse')?.fix?.action).toEqual({ type: 'merge-bi', keepId: 3, deleteId: 5 });
  });

  it('has German texts for all hints and fixes', () => {
    const texts = issues.flatMap((i) => [i.text, ...(i.fix ? [i.fix.label] : [])]);
    expect(texts.filter((text) => !(text in DE))).toEqual([]);
  });
});

describe('overlay without documented tunnel', () => {
  it('proposes to document the tunnel with the LAN IP as outside IP', () => {
    const objects = [
      { key: 'dcim.device:3', type: 'device', name: 'cluster-node-3' },
      { key: 'ipam.prefix:1', type: 'prefix', name: '192.168.2.0/24' },
      { key: 'ipam.prefix:2', type: 'prefix', name: '100.64.0.0/10' },
    ] as ObjectDescriptor[];
    const issues = checkData(objects, {
      runs_on: [], part_of: [], flows: [],
      member_of: [{
        id: 'member_of:dcim.device:3:ipam.prefix:2', source: 'dcim.device:3', target: 'ipam.prefix:2',
        overlay: true, via: ['ipam.prefix:1'], tunnel_issue: 'no_termination',
        interface: { type: 'dcim.interface', id: 7 }, outside_ip_id: 42,
      }],
    });
    const issue = issues.find((i) => i.rule === 'overlay-tunnel')!;
    expect(issue.params.via).toBe('192.168.2.0/24');
    expect(issue.fix?.action).toEqual({
      type: 'tunnel-termination', name: '100.64.0.0/10 cluster-node-3',
      interfaceType: 'dcim.interface', interfaceId: 7, outsideIpId: 42,
    });
  });
});
