import { describe, expect, it } from 'vitest';
import { checkData, inCgnat } from './datacheck';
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

describe('data check: overlay networks and backups', () => {
  const net = (key: string, name: string, overlay: boolean, subtitle = '') => ({
    ...base, key, name, subtitle, type: key.startsWith('ipam.vlan') ? 'vlan' : 'prefix',
    network: { vrf: null, vlan_key: null, vid: null, overlay },
  } as ObjectDescriptor);
  const empty = { runs_on: [], part_of: [], flows: [] };

  it('finds VPN networks without the overlay tag', () => {
    expect(inCgnat('100.64.0.0/10')).toBe(true);
    expect(inCgnat('100.127.1.0/24')).toBe(true);
    expect(inCgnat('100.128.0.0/16')).toBe(false);
    expect(inCgnat('10.100.0.0/16')).toBe(false);
    const found = checkData([
      net('ipam.prefix:1', '100.64.0.0/10', false),
      net('ipam.prefix:2', '100.64.0.0/10', true),
      net('ipam.prefix:3', '10.8.0.0/24', false, 'WireGuard'),
      net('ipam.prefix:4', '192.168.2.0/24', false, 'Home'),
    ], empty).filter((i) => i.rule === 'overlay-tag');
    expect(found.map((i) => i.keys[0])).toEqual(['ipam.prefix:1', 'ipam.prefix:3']);
    expect(found[0].fix?.action).toEqual({ type: 'mark', key: 'ipam.prefix:1', mark: 'overlay' });
  });

  it('asks for a backup of databases unless one is connected or none is needed', () => {
    const NAS = 'virtualization.virtualmachine:5';
    const objs = [
      host('virtualization.virtualmachine:2', 'morty'),
      svc('ipam.service:3', 'postgres', 'virtualization.virtualmachine:2', [5432]),
      svc('ipam.service:5', 'mariadb', 'virtualization.virtualmachine:2', [3306]),
      { ...svc('ipam.service:6', 'redis', 'virtualization.virtualmachine:2', [6379]) },
      { ...svc('ipam.service:7', 'mysql', NAS, [3306]), no_backup: true } as ObjectDescriptor,
      svc('ipam.service:8', 'restic', 'virtualization.virtualmachine:9', [8000]),
      host('virtualization.virtualmachine:9', 'backup01'),
    ];
    const backups = checkData(objs, {
      runs_on: [], part_of: [],
      // restic reads postgres; mariadb on the same host has no backup connection of its own
      flows: [flow(1, 'ipam.service:8', 'ipam.service:3')],
    }).filter((i) => i.rule === 'backup');
    expect(backups.map((i) => i.keys[0])).toEqual(['ipam.service:5']);
    expect(backups[0].fix?.action).toEqual({ type: 'mark', key: 'ipam.service:5', mark: 'no-backup' });
    // Without any backup connection both databases are reported; redis is no database by name
    const none = checkData(objs, empty).filter((i) => i.rule === 'backup').map((i) => i.keys[0]);
    expect(none).toEqual(['ipam.service:3', 'ipam.service:5']);
  });

  it('skips a database whose host or application needs no backup', () => {
    const objs = [
      { ...host('virtualization.virtualmachine:2', 'morty'), no_backup: true } as ObjectDescriptor,
      svc('ipam.service:3', 'postgres', 'virtualization.virtualmachine:2', [5432]),
    ];
    expect(checkData(objs, empty).some((i) => i.rule === 'backup')).toBe(false);
  });

  it('has German texts for the new hints', () => {
    const texts = checkData([
      net('ipam.prefix:1', '100.64.0.0/10', false),
      svc('ipam.service:3', 'postgres', 'virtualization.virtualmachine:2', [5432]),
    ], empty).flatMap((i) => [i.text, ...(i.fix ? [i.fix.label] : [])]);
    expect(texts.filter((text) => !(text in DE))).toEqual([]);
  });
});
