import { parseKey } from './graph';
import { looksLikeProxy } from './templates';
import type { Flow, GraphEdges, ObjectDescriptor } from './types';

/** A change the data check can apply with one click. */
export type FixAction =
  | { type: 'delete'; flowId: number }
  | { type: 'update'; flowId: number; data: Record<string, unknown> }
  | { type: 'merge-bi'; keepId: number; deleteId: number }
  /** Put a NetBox tag on the object (overlay network, no backup needed). */
  | { type: 'mark'; key: string; mark: 'overlay' | 'no-backup' };

export interface Issue {
  /** Stable id (rule + objects), used as React key and to dismiss. */
  id: string;
  rule: string;
  severity: 'warning' | 'info';
  /** English source text with {placeholders}; translated by the panel. */
  text: string;
  params: Record<string, string | number>;
  /** Objects to jump to. */
  keys: string[];
  flowId?: number;
  fix?: { label: string; action: FixAction };
}

const isHost = (d: ObjectDescriptor | null | undefined) => d?.type === 'device' || d?.type === 'virtualmachine';

function flowName(f: Flow, name: (k: string) => string): string {
  return `${name(f.source)} → ${name(f.target)}${f.port ? ` (${f.port})` : ''}`;
}

/**
 * Typical modelling mistakes, found on the data of one canvas:
 *   - a data flow between a service and the host it runs on (that is "runs on", not a connection)
 *   - the same connection twice, or two one-way connections that are one bidirectional connection
 *   - a connection from a reverse proxy marked "uses" instead of "proxy"
 *   - a connection to a host although one of its services listens on that port (should end at the service)
 *   - a connection without port although the target service has exactly one
 *   - a proxy connection to a device/VM, an application without services, a service nobody uses
 *   - a Kubernetes cluster without nodes on the canvas, a namespace or workload without a cluster
 *   - a VPN network (Tailscale range 100.64.0.0/10, or named like a VPN) without the overlay tag
 *   - a database or storage without a connection to a backup (unless tagged "no backup needed")
 */
export function checkData(objects: ObjectDescriptor[], edges: GraphEdges): Issue[] {
  const byKey = new Map(objects.map((o) => [o.key, o]));
  const name = (k: string) => byKey.get(k)?.name ?? k;
  const issues: Issue[] = [];
  const flows = edges.flows.filter((f) => f.status !== 'disabled');

  // Services per host (on this canvas)
  const servicesOf = new Map<string, ObjectDescriptor[]>();
  for (const o of objects) {
    if (!o.service?.parent_key) continue;
    if (!servicesOf.has(o.service.parent_key)) servicesOf.set(o.service.parent_key, []);
    servicesOf.get(o.service.parent_key)!.push(o);
  }

  const seen = new Map<string, Flow>();
  for (const f of flows) {
    const src = byKey.get(f.source);
    const tgt = byKey.get(f.target);

    // 1. Service <-> its own host
    const svcHost = (a?: ObjectDescriptor, b?: ObjectDescriptor) => !!a?.service && !!b && a.service.parent_key === b.key;
    if (svcHost(src, tgt) || svcHost(tgt, src)) {
      issues.push({
        id: `self-host:${f.id}`, rule: 'self-host', severity: 'warning', flowId: f.id, keys: [f.source, f.target],
        text: '{flow}: a service and the host it runs on are linked by "runs on" already; this connection is not needed.',
        params: { flow: flowName(f, name) },
        fix: { label: 'Delete connection', action: { type: 'delete', flowId: f.id } },
      });
      continue;
    }

    // 2. Duplicates (same ends, port and protocol) and reversed one-way pairs
    const sig = `${f.source}|${f.target}|${f.port ?? ''}|${f.protocol}`;
    const twin = seen.get(sig);
    if (twin) {
      issues.push({
        id: `duplicate:${f.id}`, rule: 'duplicate', severity: 'warning', flowId: f.id, keys: [f.source, f.target],
        text: '{flow} exists twice.', params: { flow: flowName(f, name) },
        fix: { label: 'Delete the duplicate', action: { type: 'delete', flowId: f.id } },
      });
      continue;
    }
    const reverse = seen.get(`${f.target}|${f.source}|${f.port ?? ''}|${f.protocol}`);
    if (reverse && f.direction === 'uni' && reverse.direction === 'uni' && f.kind !== 'proxy' && reverse.kind !== 'proxy') {
      issues.push({
        id: `reverse:${f.id}`, rule: 'reverse', severity: 'info', flowId: f.id, keys: [f.source, f.target],
        text: '{a} and {b} are connected in both directions with two one-way connections; one bidirectional connection is clearer.',
        params: { a: name(f.source), b: name(f.target) },
        fix: { label: 'Merge into one bidirectional connection', action: { type: 'merge-bi', keepId: reverse.id, deleteId: f.id } },
      });
    }
    seen.set(sig, f);

    // 3. Reverse proxy marked "uses"
    const proxySource = (src?.type === 'service' || src?.type === 'application')
      && looksLikeProxy(src.name, src.service?.parent_name);
    if (proxySource && (f.kind ?? 'uses') === 'uses' && tgt && !isHost(tgt) && !looksLikeProxy(tgt.name)
      && tgt.service?.protocol !== 'udp') {
      issues.push({
        id: `proxy-kind:${f.id}`, rule: 'proxy-kind', severity: 'warning', flowId: f.id, keys: [f.source, f.target],
        text: '{flow}: {proxy} looks like a reverse proxy. Mark the connection as "proxy" so the impact analysis shows the target as unreachable when the proxy fails.',
        params: { flow: flowName(f, name), proxy: src!.name },
        fix: { label: 'Set kind to "proxy"', action: { type: 'update', flowId: f.id, data: { kind: 'proxy' } } },
      });
    }

    // 4. Connection ends at a host although one of its services listens on that port
    if (isHost(tgt) && f.port) {
      const match = (servicesOf.get(f.target) ?? []).filter((s) => s.service?.ports.includes(f.port!));
      if (match.length === 1) {
        const svc = match[0];
        const parsed = parseKey(svc.key)!;
        issues.push({
          id: `to-host:${f.id}`, rule: 'to-host', severity: 'warning', flowId: f.id, keys: [f.source, f.target, svc.key],
          text: '{flow} ends at the host, but the service {service} listens on port {port}. Connections should end at the service.',
          params: { flow: flowName(f, name), service: svc.name, port: f.port },
          fix: {
            label: 'Connect to the service',
            action: { type: 'update', flowId: f.id, data: { target_type: parsed.label, target_id: parsed.id } },
          },
        });
      }
    }

    // 5. Missing port although the target service has exactly one
    if (f.port === null && tgt?.service && tgt.service.ports.length === 1) {
      issues.push({
        id: `no-port:${f.id}`, rule: 'no-port', severity: 'info', flowId: f.id, keys: [f.source, f.target],
        text: '{flow} has no port; {service} listens on {port}.',
        params: { flow: flowName(f, name), service: tgt.name, port: tgt.service.ports[0] },
        fix: { label: 'Use port {port}', action: { type: 'update', flowId: f.id, data: { port: tgt.service.ports[0] } } },
      });
    }

    // 6. Proxy to a whole device/VM
    if (f.kind === 'proxy' && isHost(tgt)) {
      issues.push({
        id: `proxy-host:${f.id}`, rule: 'proxy-host', severity: 'info', flowId: f.id, keys: [f.source, f.target],
        text: '{flow}: a proxy forwards to a service (port), not to a whole host. Create the service on {host} and connect to it.',
        params: { flow: flowName(f, name), host: name(f.target) },
      });
    }
  }

  // 7. Applications without services, services nobody uses or groups
  const partOf = new Set((edges.part_of ?? []).map((p) => p.source));
  const hasParts = new Set((edges.part_of ?? []).map((p) => p.target));
  const flowEnds = new Set(edges.flows.flatMap((f) => [f.source, f.target]));
  for (const portal of edges.portals ?? []) {
    flowEnds.add(portal.source);
    flowEnds.add(portal.target);
  }
  for (const o of objects) {
    if (o.type === 'application' && !o.application?.service_keys.length && !o.application?.cluster && !hasParts.has(o.key)) {
      issues.push({
        id: `app-empty:${o.key}`, rule: 'app-empty', severity: 'warning', keys: [o.key],
        text: 'The application {name} has no services, so the impact analysis cannot tell where it runs.',
        params: { name: o.name },
      });
    }
    if (o.type === 'service' && !partOf.has(o.key) && !flowEnds.has(o.key)) {
      issues.push({
        id: `svc-alone:${o.key}`, rule: 'svc-alone', severity: 'info', keys: [o.key],
        text: 'The service {name} is not part of an application and has no connections.',
        params: { name: o.name },
      });
    }
  }
  issues.push(...checkKubernetes(objects, edges), ...checkOverlays(objects), ...checkBackups(objects, edges));
  return issues;
}

function checkKubernetes(objects: ObjectDescriptor[], edges: GraphEdges): Issue[] {
  const issues: Issue[] = [];
  const entries = edges.clusters ?? [];
  const inCluster = new Set(entries.flatMap((c) => [...c.vms, ...c.floating]));
  for (const o of objects) {
    if (o.cluster?.kubernetes && !entries.some((c) => c.key === o.key && c.hosts.length)) {
      issues.push({
        id: `k8s-no-nodes:${o.key}`, rule: 'k8s-no-nodes', severity: 'info', keys: [o.key],
        text: 'The Kubernetes cluster {name} has no nodes on this canvas, so the impact analysis cannot tell what happens when a node fails. "Add missing" places them.',
        params: { name: o.name },
      });
    }
    if (o.type === 'workload' && !inCluster.has(o.key)) {
      issues.push({
        id: `workload-alone:${o.key}`, rule: 'workload-alone', severity: 'warning', keys: [o.key],
        text: '{name} is not assigned to a cluster, so the impact analysis cannot tell where it runs.',
        params: { name: o.name },
      });
    }
  }
  return issues;
}

const VPN_NAME = /tailscale|tailnet|headscale|zerotier|wireguard|netbird|nebula|\bvpn\b/i;

/** The address lies in 100.64.0.0/10 (carrier-grade NAT, used by Tailscale). */
export function inCgnat(prefix: string): boolean {
  const m = /^100\.(\d{1,3})\./.exec(prefix.trim());
  return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127;
}

function checkOverlays(objects: ObjectDescriptor[]): Issue[] {
  const issues: Issue[] = [];
  for (const o of objects) {
    if (!o.network || o.network.overlay !== false) continue; // older backends send no flag
    const named = VPN_NAME.test(`${o.name} ${o.subtitle}`);
    if (!(o.type === 'prefix' && inCgnat(o.name)) && !named) continue;
    issues.push({
      id: `overlay-tag:${o.key}`, rule: 'overlay-tag', severity: 'warning', keys: [o.key],
      text: '{name} looks like a VPN network (Tailscale, WireGuard, …) but is not tagged as overlay. The impact analysis counts it as a second path, so servers stay reachable when the network below fails.',
      params: { name: o.name },
      fix: { label: 'Mark as VPN (overlay)', action: { type: 'mark', key: o.key, mark: 'overlay' } },
    });
  }
  return issues;
}

/** Services that hold data worth a backup (by name). */
const DATA_NAME = /\b(postgres(ql)?|pgsql|mysql|mariadb|mongo(db)?|influx(db)?|clickhouse|elasticsearch|opensearch|couchdb|cassandra|timescaledb|minio|nfs|smb|samba|cifs|iscsi|database|db)\b/i;
/** Backup software, services and hosts (by name). */
const BACKUP_NAME = /backup|restic|borg|kopia|duplicati|duplicacy|veeam|urbackup|bacula|bareos|\bpbs\b|rclone|rsnapshot|velero/i;
const DATA_ICONS = new Set(['mdi-database', 'mdi-harddisk']);

/**
 * Databases and storage (by service name, or applications with the database/storage icon) need a connection to a
 * backup (a service, application or host named like backup software) from themselves, their host or their
 * application. Objects tagged "no backup needed" (on the service, its host or its application) are skipped.
 */
function checkBackups(objects: ObjectDescriptor[], edges: GraphEdges): Issue[] {
  const byKey = new Map(objects.map((o) => [o.key, o]));
  const appsOf = new Map<string, string[]>();
  for (const p of edges.part_of ?? []) {
    if (!appsOf.has(p.source)) appsOf.set(p.source, []);
    appsOf.get(p.source)!.push(p.target);
  }
  const isData = (o: ObjectDescriptor) => (o.type === 'service' && DATA_NAME.test(o.name))
    || (o.type === 'application' && DATA_ICONS.has(o.application?.icon ?? ''));
  const isBackup = (o: ObjectDescriptor | undefined) => !!o && (BACKUP_NAME.test(o.name)
    || (o.type === 'application' && o.application?.icon === 'mdi-backup-restore'));

  // Backup side: backup objects plus the hosts and applications of backup services
  const backup = new Set<string>();
  for (const o of objects) {
    if (!isBackup(o)) continue;
    backup.add(o.key);
    if (o.service?.parent_key) backup.add(o.service.parent_key);
    for (const a of appsOf.get(o.key) ?? []) backup.add(a);
  }
  const links = edges.flows.filter((f) => f.status !== 'disabled');

  const issues: Issue[] = [];
  for (const o of objects) {
    if (!isData(o) || isBackup(o)) continue;
    // Applications: only when none of their services is checked on its own
    const services = o.type === 'application' ? o.application?.service_keys ?? [] : [];
    if (services.some((k) => { const s = byKey.get(k); return s && isData(s); })) continue;
    const side = new Set<string>([o.key, ...(appsOf.get(o.key) ?? []), ...services]);
    for (const k of [...side]) {
      const host = byKey.get(k)?.service?.parent_key;
      if (host) side.add(host);
    }
    if ([...side].some((k) => byKey.get(k)?.no_backup)) continue;
    const covered = links.some((f) => (side.has(f.source) && backup.has(f.target)) || (side.has(f.target) && backup.has(f.source)));
    if (covered) continue;
    issues.push({
      id: `backup:${o.key}`, rule: 'backup', severity: 'info', keys: [o.key],
      text: '{name} holds data but has no connection to a backup on this canvas. Draw one (e.g. from the backup service), or mark it if it needs no backup.',
      params: { name: o.name },
      fix: { label: 'No backup needed', action: { type: 'mark', key: o.key, mark: 'no-backup' } },
    });
  }
  return issues;
}
