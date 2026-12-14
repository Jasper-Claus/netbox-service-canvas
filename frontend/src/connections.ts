/**
 * Connection management without UI: filtering the connection list, building bulk changes and checking where an end
 * of a connection may be moved to. Pure functions, so the panels stay thin and everything here is testable.
 */
import { parseKey } from './graph';
import { NO_CONNECTION_TYPES, type Flow, type ObjectDescriptor } from './types';

export interface FlowFilter {
  /** Matches the names of both ends, the protocol, the port, the data description and the description. */
  text?: string;
  protocol?: string;
  status?: string;
  kind?: string;
  /** Line colour on this canvas (rrggbb, '' = status colour); unset = any. Needs colorOf. */
  color?: string;
}

const norm = (s: string | null | undefined) => (s ?? '').toLocaleLowerCase().trim();

/** Connections matching every set field of the filter (empty fields match everything). */
export function filterFlows(
  flows: Flow[], filter: FlowFilter, describe: (key: string) => ObjectDescriptor | null,
  colorOf?: (flowId: number) => string,
): Flow[] {
  const words = norm(filter.text).split(/\s+/).filter(Boolean);
  return flows.filter((f) => {
    if (filter.protocol && f.protocol !== filter.protocol) return false;
    if (filter.color !== undefined && colorOf && colorOf(f.id) !== filter.color) return false;
    if (filter.status && f.status !== filter.status) return false;
    if (filter.kind && (f.kind ?? 'uses') !== filter.kind) return false;
    if (!words.length) return true;
    const haystack = norm([
      describe(f.source)?.name ?? f.source,
      describe(f.target)?.name ?? f.target,
      f.protocol_label || f.protocol,
      f.port ?? '',
      f.data_description,
      f.description,
      f.redundancy_group ?? '',
    ].join(' '));
    return words.every((w) => haystack.includes(w));
  });
}

/** Sorted by source name, then target name, then id (stable list order). */
export function sortFlows(flows: Flow[], describe: (key: string) => ObjectDescriptor | null): Flow[] {
  const name = (key: string) => norm(describe(key)?.name ?? key);
  return [...flows].sort((a, b) => name(a.source).localeCompare(name(b.source))
    || name(a.target).localeCompare(name(b.target)) || a.id - b.id);
}

/** Fields that can be changed for several connections at once. */
export const BULK_FIELDS = ['status', 'protocol', 'kind', 'redundancy_group'] as const;
export type BulkField = typeof BULK_FIELDS[number];
export type BulkChange = Partial<Record<BulkField, string>>;

/**
 * PATCH payloads for a bulk change: one per connection (duplicates once), only the fields that are set. Unknown fields
 * are an error, so that nothing outside the list (source, target, port) is ever changed for many connections.
 * `redundancy_group` may be set to "" (remove from the group); the other fields need a value.
 */
export function bulkPatches(ids: number[], change: BulkChange): Array<{ id: number; data: Partial<Record<BulkField, string>> }> {
  const data: Partial<Record<BulkField, string>> = {};
  for (const [field, value] of Object.entries(change)) {
    if (!(BULK_FIELDS as readonly string[]).includes(field)) throw new Error(`Field "${field}" cannot be changed in bulk.`);
    if (value === undefined) continue;
    if (value === '' && field !== 'redundancy_group') continue;
    data[field as BulkField] = value;
  }
  if (!Object.keys(data).length) return [];
  return [...new Set(ids)].map((id) => ({ id, data: { ...data } }));
}

export interface BulkOutcome {
  done: number[];
  failed: Array<{ id: number; message: string }>;
}

/** Runs one request per connection, one after the other; failures are collected instead of stopping the rest. */
export async function runBulk(ids: number[], request: (id: number) => Promise<unknown>): Promise<BulkOutcome> {
  const outcome: BulkOutcome = { done: [], failed: [] };
  for (const id of ids) {
    try {
      await request(id);
      outcome.done.push(id);
    } catch (e) {
      outcome.failed.push({ id, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return outcome;
}

export type ConnectionEnd = 'source' | 'target';

export type ReconnectResult =
  | { data: { source_type: string; source_id: number } | { target_type: string; target_id: number } }
  | { error: string };

/**
 * PATCH payload that moves one end of a connection to another object, or the reason why that is not possible: no
 * object there, an object type that cannot be an endpoint (networks, canvas links, DNS records), the object at the
 * other end (a connection to itself) or the object the end is already attached to. Error texts are English source
 * strings for t().
 */
export function reconnectPatch(flow: Flow, end: ConnectionEnd, to: ObjectDescriptor | null): ReconnectResult {
  if (!to) return { error: 'Drop the end of the line on an object.' };
  if (NO_CONNECTION_TYPES.has(to.type)) return { error: 'Networks, canvas links and DNS records cannot be connection endpoints.' };
  const other = end === 'source' ? flow.target : flow.source;
  const current = end === 'source' ? flow.source : flow.target;
  if (to.key === current) return { error: 'The line already ends there.' };
  if (to.key === other) return { error: 'A connection cannot lead from an object to itself.' };
  const parsed = parseKey(to.key);
  if (!parsed) return { error: 'Drop the end of the line on an object.' };
  return end === 'source'
    ? { data: { source_type: parsed.label, source_id: parsed.id } }
    : { data: { target_type: parsed.label, target_id: parsed.id } };
}
