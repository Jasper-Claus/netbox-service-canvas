import { describe, expect, it } from 'vitest';
import { bulkPatches, filterFlows, reconnectPatch, runBulk, sortFlows } from './connections';
import { parseKey } from './graph';
import type { Flow, ObjectDescriptor } from './types';

function desc(key: string, type: ObjectDescriptor['type'], name: string): ObjectDescriptor {
  return { key, type, id: parseKey(key)!.id, name, url: '/x/', status: null, primary_ip: null, subtitle: '' };
}

const OBJECTS: Record<string, ObjectDescriptor> = {
  'ipam.service:1': desc('ipam.service:1', 'service', 'traefik'),
  'ipam.service:2': desc('ipam.service:2', 'service', 'grafana'),
  'ipam.service:3': desc('ipam.service:3', 'service', 'postgres'),
  'dcim.device:4': desc('dcim.device:4', 'device', 'pve1'),
  'ipam.prefix:5': desc('ipam.prefix:5', 'prefix', '10.0.10.0/24'),
  'ipam.vlan:6': desc('ipam.vlan:6', 'vlan', 'vlan10'),
  'netbox_service_canvas.canvas:7': desc('netbox_service_canvas.canvas:7', 'canvas', 'Other canvas'),
};
const describe_ = (key: string) => OBJECTS[key] ?? null;

function flow(id: number, source: string, target: string, extra: Partial<Flow> = {}): Flow {
  return {
    id, source, target, direction: 'uni', protocol: 'tcp', protocol_label: 'TCP', port: null, status: 'active',
    status_label: 'Active', data_description: '', description: '', hop_count: 0, url: '/x/', ...extra,
  };
}

const FLOWS: Flow[] = [
  flow(1, 'ipam.service:1', 'ipam.service:2', { protocol: 'https', protocol_label: 'HTTPS', port: 443, kind: 'proxy' }),
  flow(2, 'ipam.service:2', 'ipam.service:3', { port: 5432, data_description: 'Dashboards' }),
  flow(3, 'ipam.service:1', 'ipam.service:3', { status: 'planned', status_label: 'Planned' }),
  flow(4, 'ipam.service:2', 'dcim.device:4', { protocol: 'udp', protocol_label: 'UDP', redundancy_group: 'syslog' }),
];

describe('connection list filter', () => {
  const ids = (list: Flow[]) => list.map((f) => f.id);

  it('without a filter returns everything', () => {
    expect(ids(filterFlows(FLOWS, {}, describe_))).toEqual([1, 2, 3, 4]);
  });

  it('filters by protocol, status and kind; "uses" is the default kind', () => {
    expect(ids(filterFlows(FLOWS, { protocol: 'https' }, describe_))).toEqual([1]);
    expect(ids(filterFlows(FLOWS, { status: 'planned' }, describe_))).toEqual([3]);
    expect(ids(filterFlows(FLOWS, { kind: 'proxy' }, describe_))).toEqual([1]);
    expect(ids(filterFlows(FLOWS, { kind: 'uses' }, describe_))).toEqual([2, 3, 4]);
  });

  it('searches the names of both ends, port, data description and group; all words must match', () => {
    expect(ids(filterFlows(FLOWS, { text: 'postgres' }, describe_))).toEqual([2, 3]);
    expect(ids(filterFlows(FLOWS, { text: 'GRAFANA postgres' }, describe_))).toEqual([2]);
    expect(ids(filterFlows(FLOWS, { text: '5432' }, describe_))).toEqual([2]);
    expect(ids(filterFlows(FLOWS, { text: 'dashboards' }, describe_))).toEqual([2]);
    expect(ids(filterFlows(FLOWS, { text: 'syslog' }, describe_))).toEqual([4]);
    expect(ids(filterFlows(FLOWS, { text: 'nothing-like-this' }, describe_))).toEqual([]);
  });

  it('combines fields with AND', () => {
    expect(ids(filterFlows(FLOWS, { text: 'traefik', status: 'active' }, describe_))).toEqual([1]);
    expect(ids(filterFlows(FLOWS, { text: 'traefik', protocol: 'udp' }, describe_))).toEqual([]);
  });

  it('sorts by source name, then target name', () => {
    expect(ids(sortFlows(FLOWS, describe_))).toEqual([2, 4, 1, 3]);
  });
});

describe('bulk changes', () => {
  it('builds one PATCH per connection with only the set fields', () => {
    expect(bulkPatches([1, 2, 2], { status: 'planned', protocol: undefined })).toEqual([
      { id: 1, data: { status: 'planned' } },
      { id: 2, data: { status: 'planned' } },
    ]);
  });

  it('allows removing the redundancy group, ignores other empty fields', () => {
    expect(bulkPatches([3], { redundancy_group: '', status: '' })).toEqual([{ id: 3, data: { redundancy_group: '' } }]);
  });

  it('does nothing without ids or without a change', () => {
    expect(bulkPatches([], { status: 'planned' })).toEqual([]);
    expect(bulkPatches([1, 2], {})).toEqual([]);
  });

  it('refuses fields that must not change for many connections at once', () => {
    expect(() => bulkPatches([1], { source_id: '5' } as never)).toThrow(/source_id/);
    expect(() => bulkPatches([1], { port: '80' } as never)).toThrow(/port/);
  });

  it('runs every request and collects failures', async () => {
    const seen: number[] = [];
    const outcome = await runBulk([1, 2, 3], async (id) => {
      seen.push(id);
      if (id === 2) throw new Error('permission denied');
    });
    expect(seen).toEqual([1, 2, 3]);
    expect(outcome).toEqual({ done: [1, 3], failed: [{ id: 2, message: 'permission denied' }] });
  });
});

describe('reconnect', () => {
  const f = FLOWS[1]; // grafana -> postgres

  it('moves the target to another object', () => {
    expect(reconnectPatch(f, 'target', OBJECTS['dcim.device:4']))
      .toEqual({ data: { target_type: 'dcim.device', target_id: 4 } });
  });

  it('moves the source to another object', () => {
    expect(reconnectPatch(f, 'source', OBJECTS['ipam.service:1']))
      .toEqual({ data: { source_type: 'ipam.service', source_id: 1 } });
  });

  it('refuses empty space, networks, canvas links, the same object and a loop', () => {
    expect(reconnectPatch(f, 'target', null)).toHaveProperty('error');
    expect(reconnectPatch(f, 'target', OBJECTS['ipam.prefix:5'])).toHaveProperty('error');
    expect(reconnectPatch(f, 'target', OBJECTS['ipam.vlan:6'])).toHaveProperty('error');
    expect(reconnectPatch(f, 'target', OBJECTS['netbox_service_canvas.canvas:7'])).toHaveProperty('error');
    expect(reconnectPatch(f, 'target', OBJECTS['ipam.service:3'])).toEqual({ error: 'The line already ends there.' });
    expect(reconnectPatch(f, 'target', OBJECTS['ipam.service:2']))
      .toEqual({ error: 'A connection cannot lead from an object to itself.' });
    expect(reconnectPatch(f, 'source', OBJECTS['ipam.service:3']))
      .toEqual({ error: 'A connection cannot lead from an object to itself.' });
  });
});
