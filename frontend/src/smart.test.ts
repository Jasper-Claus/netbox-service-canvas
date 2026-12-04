import { describe, expect, it } from 'vitest';
import { existingBetween, suggestConnection } from './smart';
import { looksLikeProxy, searchTemplates, templateForName } from './templates';
import type { Flow, ObjectDescriptor } from './types';

const svc = (key: string, name: string, ports: number[], parent = 'host', protocol = 'tcp') => ({
  key, type: 'service', id: 1, name, url: '', status: null, primary_ip: null, subtitle: '',
  service: { protocol, protocol_label: protocol.toUpperCase(), ports, parent_key: 'dcim.device:1', parent_type: 'device', parent_name: parent },
} as ObjectDescriptor);

describe('smart connections', () => {
  const traefik = svc('ipam.service:1', 'traefik', [80, 443], 'jerry');
  const grafana = svc('ipam.service:2', 'grafana', [3000]);
  const pg = svc('ipam.service:3', 'postgres', [5432]);

  it('takes the port from the target and suggests proxy for a reverse proxy', () => {
    const s = suggestConnection(traefik, grafana);
    expect(s).toMatchObject({ port: 3000, kind: 'proxy', protocol: 'http', proxyHint: 'traefik' });
  });

  it('uses "uses" for ordinary sources', () => {
    expect(suggestConnection(grafana, pg)).toMatchObject({ port: 5432, kind: 'uses', protocol: 'tcp', proxyHint: null });
  });

  it('recognises a proxy by its host name and reads ports of an application', () => {
    const https = svc('ipam.service:4', 'https', [443], 'nginx-01');
    const app = {
      ...grafana, key: 'netbox_service_canvas.application:1', type: 'application', service: undefined,
      application: { version: '', web_url: '', description: '', service_keys: ['ipam.service:2'] },
    } as ObjectDescriptor;
    const s = suggestConnection(https, app, (k) => (k === grafana.key ? grafana : null));
    expect(s).toMatchObject({ kind: 'proxy', port: 3000, ports: [3000] });
  });

  it('does not suggest proxy for a VM named like a proxy or a UDP target', () => {
    const vm = { ...traefik, key: 'virtualization.virtualmachine:1', type: 'virtualmachine', name: 'Pangolin', service: undefined } as ObjectDescriptor;
    const gerbil = svc('ipam.service:5', 'gerbil', [51820], 'jerry', 'udp');
    expect(suggestConnection(vm, gerbil).kind).toBe('uses');
    expect(suggestConnection(traefik, gerbil).kind).toBe('uses');
  });

  it('finds existing connections in both directions', () => {
    const flows = [{ id: 1, source: 'a', target: 'b' }, { id: 2, source: 'b', target: 'a' }, { id: 3, source: 'a', target: 'c' }] as Flow[];
    expect(existingBetween(flows, 'a', 'b').map((f) => f.id)).toEqual([1, 2]);
  });
});

describe('service templates', () => {
  it('searches by name, title and port', () => {
    expect(searchTemplates('5432').map((tpl) => tpl.name)).toEqual(['postgresql']);
    expect(searchTemplates('graf')[0].name).toBe('grafana');
    expect(searchTemplates('', 'proxy').every((tpl) => tpl.category === 'proxy')).toBe(true);
  });

  it('maps service names to templates and recognises proxies', () => {
    expect(templateForName('traefik-internal')?.title).toBe('Traefik');
    expect(templateForName('unknown')).toBeNull();
    expect(looksLikeProxy('Caddy', null)).toBe(true);
    expect(looksLikeProxy('grafana')).toBe(false);
  });
});
