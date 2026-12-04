import { guessProtocol } from './choices';
import { looksLikeProxy } from './templates';
import type { Flow, ObjectDescriptor } from './types';

export interface ConnectionSuggestion {
  /** Ports offered for the connection (from the target service or the services of the target application). */
  ports: number[];
  port: number | null;
  protocol: string;
  kind: 'uses' | 'proxy';
  /** Name that made us suggest "proxy" (source, its host or application), if any. */
  proxyHint: string | null;
}

/** Ports and transport of the target: its own service, or the services of the application. */
function targetPorts(target: ObjectDescriptor, describe?: (key: string) => ObjectDescriptor | null) {
  if (target.service) return { ports: target.service.ports ?? [], transport: target.service.protocol };
  if (target.application && describe) {
    const ports: number[] = [];
    let transport = '';
    for (const key of target.application.service_keys) {
      const svc = describe(key)?.service;
      if (!svc) continue;
      transport ||= svc.protocol;
      for (const p of svc.ports ?? []) if (!ports.includes(p)) ports.push(p);
    }
    return { ports, transport };
  }
  return { ports: [] as number[], transport: '' };
}

/**
 * Defaults for a new connection: the port of the target, a protocol matching it, and kind "proxy" when the source
 * looks like a reverse proxy or tunnel (traefik, nginx, caddy, haproxy, pangolin, …) and the target is not.
 */
export function suggestConnection(
  source: ObjectDescriptor,
  target: ObjectDescriptor,
  describe?: (key: string) => ObjectDescriptor | null,
): ConnectionSuggestion {
  const { ports, transport } = targetPorts(target, describe);
  const port = ports[0] ?? null;
  // The source itself, or the host it runs on (e.g. service "https" on VM "traefik")
  const sourceNames = [source.name, source.service?.parent_name];
  // Only services/applications proxy (a VM named "pangolin" running a tunnel client just uses the tunnel)
  const proxySource = (source.type === 'service' || source.type === 'application') && looksLikeProxy(...sourceNames);
  const targetIsProxy = looksLikeProxy(target.name);
  const kind = proxySource && !targetIsProxy && transport !== 'udp'
    && target.type !== 'device' && target.type !== 'virtualmachine' ? 'proxy' : 'uses';
  let protocol = guessProtocol(port ?? undefined, transport || undefined);
  // A reverse proxy talks HTTP to its backends, whatever port they listen on
  if (kind === 'proxy' && (protocol === 'tcp' || port === null) && transport !== 'udp') protocol = port === 443 || port === 8443 ? 'https' : 'http';
  return {
    ports,
    port,
    protocol,
    kind,
    proxyHint: kind === 'proxy' ? (sourceNames.find((n) => looksLikeProxy(n)) ?? null) : null,
  };
}

/** Existing connections between the two objects (either direction), to warn about duplicates. */
export function existingBetween(flows: Flow[], a: string, b: string): Flow[] {
  return flows.filter((f) => (f.source === a && f.target === b) || (f.source === b && f.target === a));
}
