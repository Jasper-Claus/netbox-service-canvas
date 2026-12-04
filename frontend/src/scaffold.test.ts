import { describe, expect, it } from 'vitest';
import { scaffoldLayout } from './scaffold';
import type { ObjectDescriptor } from './types';

const base = { id: 1, url: '', status: null, primary_ip: null, subtitle: '' };
const d = (key: string, name: string, type: string, extra: Partial<ObjectDescriptor> = {}) =>
  ({ ...base, key, name, type, ...extra } as ObjectDescriptor);
const svc = (key: string, name: string, parent: string) => d(key, name, 'service', {
  service: { protocol: 'tcp', protocol_label: 'TCP', ports: [80], parent_key: parent, parent_type: '', parent_name: '' },
});

describe('canvas assistant layout', () => {
  const objects = Object.fromEntries([
    d('dcim.device:1', 'pve1', 'device'),
    d('dcim.device:2', 'jerry', 'device'),
    d('virtualization.virtualmachine:1', 'docker', 'virtualmachine', { host_key: 'dcim.device:1' }),
    d('virtualization.virtualmachine:2', 'cloudvm', 'virtualmachine', { host_key: null }),
    svc('ipam.service:1', 'grafana', 'virtualization.virtualmachine:1'),
    svc('ipam.service:2', 'traefik', 'dcim.device:2'),
    svc('ipam.service:3', 'stray', 'dcim.device:99'),
    d('netbox_service_canvas.application:1', 'Grafana', 'application', {
      application: { version: '', web_url: '', description: '', service_keys: ['ipam.service:1'] },
    }),
    d('netbox_service_canvas.application:2', 'Orphan', 'application', {
      application: { version: '', web_url: '', description: '', service_keys: [] },
    }),
  ].map((o) => [o.key, o]));
  const bands = { 'dcim.device:1': 'Home', 'dcim.device:2': 'Hetzner', 'virtualization.virtualmachine:2': 'Hetzner' };
  const result = scaffoldLayout(objects, bands, { x: 0, y: 0 }, 10, new Set(), 'Other');
  const pos = result.positions;

  it('creates one band per site, sorted, plus one for objects without host', () => {
    expect(result.bands.map((b) => b.name)).toEqual(['Hetzner', 'Home', 'Other']);
    expect(Object.keys(pos)).toHaveLength(Object.keys(objects).length);
  });

  it('places host, VM, service and application in columns, in one row', () => {
    const row = pos['dcim.device:1'].y;
    expect(pos['virtualization.virtualmachine:1'].y).toBe(row);
    expect(pos['ipam.service:1'].y).toBe(row);
    expect(pos['netbox_service_canvas.application:1'].y).toBe(row);
    const xs = ['dcim.device:1', 'virtualization.virtualmachine:1', 'ipam.service:1', 'netbox_service_canvas.application:1']
      .map((k) => pos[k].x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  });

  it('keeps bands apart and skips objects already on the canvas', () => {
    const [a, b] = result.bands;
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    const again = scaffoldLayout(objects, bands, { x: 0, y: 0 }, 10, new Set(['dcim.device:2', 'ipam.service:2']));
    expect(again.positions['dcim.device:2']).toBeUndefined();
  });
});
