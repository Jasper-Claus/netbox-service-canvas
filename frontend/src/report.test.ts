import { describe, expect, it } from 'vitest';
import { computeImpact } from './graph';
import { affectedUrls, impactCsv, impactMarkdown, impactRows } from './report';
import type { ObjectDescriptor } from './types';

const APP = 'netbox_service_canvas.application:4';
const edges = {
  runs_on: [{ id: 'r1', source: 'ipam.service:1', target: 'dcim.device:1' }],
  part_of: [{ id: 'p1', source: 'ipam.service:1', target: APP }],
  flows: [],
};
const descs: Record<string, Partial<ObjectDescriptor>> = {
  'dcim.device:1': { type: 'device', name: 'pve1', url: '/dcim/devices/1/' },
  'ipam.service:1': { type: 'service', name: 'https', url: '/ipam/services/1/' },
  [APP]: {
    type: 'application', name: '=Grafana, "prod"', url: '/app/4/',
    application: { version: '', web_url: 'https://grafana.example.org', description: '', service_keys: [] },
  },
};
const describeKey = (k: string) => (descs[k] ? ({ key: k, ...descs[k] } as ObjectDescriptor) : null);
const label = (r: string) => r;

describe('failure report', () => {
  const rows = impactRows(computeImpact('dcim.device:1', edges), describeKey);

  it('lists roots first, then affected objects', () => {
    expect(rows.map((r) => [r.role, r.name])).toEqual([
      ['failed', 'pve1'], ['direct', '=Grafana, "prod"'], ['direct', 'https'],
    ]);
    expect(affectedUrls(rows)).toEqual(['https://grafana.example.org']);
  });

  it('writes safe CSV', () => {
    const csv = impactCsv(rows, label);
    expect(csv.split('\r\n')[0]).toBe('impact,type,name,criticality,web_url,status,netbox_url');
    // formula prefix neutralised, commas and quotes quoted
    expect(csv).toContain(`"'=Grafana, ""prod"""`);
  });

  it('writes Markdown with headings and web addresses', () => {
    const md = impactMarkdown(rows, { title: 'Report', canvas: 'Lab', roleLabel: label, urlsHeading: 'URLs' });
    expect(md).toContain('## direct (2)');
    expect(md).toContain('## URLs (1)');
    expect(md).toContain('- **pve1** (device)');
  });

  it('puts critical applications first and names their criticality', () => {
    const critical: Record<string, Partial<ObjectDescriptor>> = { ...descs, 'ipam.service:1': { ...descs['ipam.service:1'], name: 'aaa' } };
    critical[APP] = { ...descs[APP], application: { ...descs[APP].application!, criticality: 'high' } };
    const describeCrit = (k: string) => (critical[k] ? ({ key: k, ...critical[k] } as ObjectDescriptor) : null);
    const crows = impactRows(computeImpact('dcim.device:1', edges), describeCrit);
    expect(crows.map((r) => r.name)).toEqual(['pve1', '=Grafana, "prod"', 'aaa']);
    const md = impactMarkdown(crows, {
      title: 'R', canvas: 'L', roleLabel: label, urlsHeading: 'U', criticalityLabel: (v) => v.toUpperCase(),
    });
    expect(md).toContain('(application) – HIGH');
    expect(impactCsv(crows, label)).toContain(',high,');
  });
});
