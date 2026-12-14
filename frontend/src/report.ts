import type { Impact } from './graph';
import type { ObjectDescriptor } from './types';

export type ReportRole = 'failed' | 'direct' | 'indirect' | 'unreachable' | 'degraded';

export interface ReportRow {
  role: ReportRole;
  key: string;
  type: string;
  name: string;
  /** Web address of an application (subdomain), if known. */
  webUrl: string;
  status: string;
  netboxUrl: string;
  /** Applications: high, medium, low or empty. */
  criticality: string;
}

const ROLE_ORDER: ReportRole[] = ['failed', 'direct', 'indirect', 'unreachable', 'degraded'];
/** Within an impact role, critical applications come first. */
const CRITICALITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };
const critRank = (r: ReportRow) => CRITICALITY_ORDER[r.criticality] ?? 3;

/** Flat, sorted list of everything a failure scenario touches. */
export function impactRows(impact: Impact, describe: (key: string) => ObjectDescriptor | null): ReportRow[] {
  const sets: Array<[ReportRole, Iterable<string>]> = [
    ['failed', impact.roots],
    ['direct', impact.direct],
    ['indirect', impact.indirect],
    ['unreachable', impact.unreachable],
    ['degraded', impact.degraded ?? []],
  ];
  const rows: ReportRow[] = [];
  for (const [role, keys] of sets) {
    for (const key of keys) {
      const d = describe(key);
      rows.push({
        role,
        key,
        type: d?.type ?? key.split(':')[0],
        name: d?.name ?? key,
        webUrl: d?.application?.web_url ?? '',
        status: d?.status?.label ?? '',
        netboxUrl: d?.url ?? '',
        criticality: d?.application?.criticality ?? '',
      });
    }
  }
  rows.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role)
    || critRank(a) - critRank(b)
    || a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  return rows;
}

/** Web addresses (subdomains) of affected applications, without duplicates. */
export function affectedUrls(rows: ReportRow[]): string[] {
  return [...new Set(rows.filter((r) => r.role !== 'failed' && r.role !== 'degraded' && r.webUrl).map((r) => r.webUrl))].sort();
}

function csvCell(value: string): string {
  // Neutralise spreadsheet formulas and quote when needed
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function impactCsv(rows: ReportRow[], roleLabel: (role: ReportRole) => string): string {
  const head = ['impact', 'type', 'name', 'criticality', 'web_url', 'status', 'netbox_url'];
  const lines = rows.map((r) => [roleLabel(r.role), r.type, r.name, r.criticality, r.webUrl, r.status, r.netboxUrl]
    .map(csvCell).join(','));
  return `${[head.join(','), ...lines].join('\r\n')}\r\n`;
}

function mdEscape(value: string): string {
  return value.replace(/([\\`*_[\]|<>])/g, '\\$1');
}

export function impactMarkdown(
  rows: ReportRow[],
  opts: {
    title: string; canvas: string; roleLabel: (role: ReportRole) => string; urlsHeading: string;
    /** Label of a criticality value ("high" → "High"); without it the raw value is shown. */
    criticalityLabel?: (value: string) => string;
  },
): string {
  const out: string[] = [`# ${mdEscape(opts.title)}`, '', `${mdEscape(opts.canvas)}`, ''];
  for (const role of ROLE_ORDER) {
    const group = rows.filter((r) => r.role === role);
    if (!group.length) continue;
    out.push(`## ${opts.roleLabel(role)} (${group.length})`, '');
    for (const r of group) {
      const url = r.webUrl ? ` – ${mdEscape(r.webUrl)}` : '';
      const crit = r.criticality ? ` – ${mdEscape(opts.criticalityLabel?.(r.criticality) ?? r.criticality)}` : '';
      out.push(`- **${mdEscape(r.name)}** (${r.type})${crit}${url}`);
    }
    out.push('');
  }
  const urls = affectedUrls(rows);
  if (urls.length) {
    out.push(`## ${opts.urlsHeading} (${urls.length})`, '');
    for (const u of urls) out.push(`- ${mdEscape(u)}`);
    out.push('');
  }
  return out.join('\n');
}
