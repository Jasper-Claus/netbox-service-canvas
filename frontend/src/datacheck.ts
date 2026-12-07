import { parseKey } from './graph';
import { looksLikeProxy } from './templates';
import type { Flow, GraphEdges, ObjectDescriptor } from './types';

/** A change the data check can apply with one click. */
export type FixAction =
  | { type: 'delete'; flowId: number }
  | { type: 'update'; flowId: number; data: Record<string, unknown> }
  | { type: 'merge-bi'; keepId: number; deleteId: number }
  /** Document an overlay (Tailscale, WireGuard) in NetBox: a tunnel terminated on the interface, with outside IP. */
  | { type: 'tunnel-termination'; name: string; interfaceType: string; interfaceId: number; outsideIpId: number };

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
 *   - a host in an overlay network (prefix tagged "overlay") whose tunnel is not documented (vpn.TunnelTermination
 *     with outside IP), so the impact analysis has to guess the underlay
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
  const flowEnds = new Set(edges.flows.flatMap((f) => [f.source, f.target]));
  for (const portal of edges.portals ?? []) {
    flowEnds.add(portal.source);
    flowEnds.add(portal.target);
  }
  for (const o of objects) {
    if (o.type === 'application' && !(o.application?.service_keys.length)) {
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
  // 8. Overlay networks (VPN, Tailscale) without a documented tunnel
  for (const m of edges.member_of ?? []) {
    if (!m.overlay || !m.tunnel_issue) continue;
    const params = { host: name(m.source), network: name(m.target) };
    if (m.tunnel_issue === 'no_outside_ip') {
      issues.push({
        id: `overlay-outside:${m.id}`, rule: 'overlay-outside', severity: 'info', keys: [m.source, m.target],
        text: '{host}: the tunnel termination of its overlay IP in {network} has no outside IP, so the network it runs over is unknown.',
        params,
      });
      continue;
    }
    const via = (m.via ?? []).map(name).join(', ');
    issues.push({
      id: `overlay-tunnel:${m.id}`, rule: 'overlay-tunnel', severity: 'info', keys: [m.source, m.target],
      text: via
        ? '{host} has an overlay IP in {network}, but no tunnel termination with outside IP. The impact analysis assumes the overlay runs over {via}.'
        : '{host} has an overlay IP in {network}, but no tunnel termination with outside IP.',
      params: via ? { ...params, via } : params,
      fix: m.interface && m.outside_ip_id ? {
        label: 'Document the tunnel in NetBox',
        action: {
          type: 'tunnel-termination', name: `${params.network} ${params.host}`,
          interfaceType: m.interface.type, interfaceId: m.interface.id, outsideIpId: m.outside_ip_id,
        },
      } : undefined,
    });
  }
  return issues;
}
