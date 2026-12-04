/**
 * Catalog of common services: one click fills name, transport protocol, ports and (optionally) an application with
 * a matching icon in the "New service" dialog.
 */
export interface ServiceTemplate {
  /** Service name in NetBox (lower case, as usual for services). */
  name: string;
  /** Display name and application name. */
  title: string;
  transport: 'tcp' | 'udp';
  ports: number[];
  /** Material Design icon for the application. */
  icon: string;
  category: 'web' | 'proxy' | 'data' | 'monitoring' | 'infra' | 'home';
  /** Reverse proxy / tunnel: suggested as "proxy" source for connections. */
  proxy?: boolean;
}

export const SERVICE_TEMPLATES: ServiceTemplate[] = [
  // Reverse proxies and tunnels
  { name: 'traefik', title: 'Traefik', transport: 'tcp', ports: [80, 443], icon: 'mdi-router-network', category: 'proxy', proxy: true },
  { name: 'nginx', title: 'nginx', transport: 'tcp', ports: [80, 443], icon: 'mdi-web', category: 'proxy', proxy: true },
  { name: 'caddy', title: 'Caddy', transport: 'tcp', ports: [80, 443], icon: 'mdi-shield-lock-outline', category: 'proxy', proxy: true },
  { name: 'haproxy', title: 'HAProxy', transport: 'tcp', ports: [80, 443], icon: 'mdi-scale-balance', category: 'proxy', proxy: true },
  { name: 'pangolin', title: 'Pangolin', transport: 'tcp', ports: [443], icon: 'mdi-tunnel-outline', category: 'proxy', proxy: true },
  { name: 'gerbil', title: 'Gerbil (WireGuard)', transport: 'udp', ports: [51820], icon: 'mdi-vpn', category: 'proxy' },
  { name: 'wireguard', title: 'WireGuard', transport: 'udp', ports: [51820], icon: 'mdi-vpn', category: 'infra' },
  // Web applications
  { name: 'https', title: 'Web (HTTPS)', transport: 'tcp', ports: [443], icon: 'mdi-web', category: 'web' },
  { name: 'http', title: 'Web (HTTP)', transport: 'tcp', ports: [80], icon: 'mdi-web', category: 'web' },
  { name: 'nextcloud', title: 'Nextcloud', transport: 'tcp', ports: [443], icon: 'mdi-cloud-outline', category: 'web' },
  { name: 'vaultwarden', title: 'Vaultwarden', transport: 'tcp', ports: [80], icon: 'mdi-shield-key-outline', category: 'web' },
  { name: 'gitea', title: 'Gitea', transport: 'tcp', ports: [3000], icon: 'mdi-git', category: 'web' },
  { name: 'gitlab', title: 'GitLab', transport: 'tcp', ports: [443], icon: 'mdi-gitlab', category: 'web' },
  { name: 'paperless', title: 'Paperless-ngx', transport: 'tcp', ports: [8000], icon: 'mdi-file-document-multiple-outline', category: 'web' },
  { name: 'immich', title: 'Immich', transport: 'tcp', ports: [2283], icon: 'mdi-image-multiple-outline', category: 'web' },
  { name: 'jellyfin', title: 'Jellyfin', transport: 'tcp', ports: [8096], icon: 'mdi-play-box-multiple-outline', category: 'web' },
  { name: 'plex', title: 'Plex', transport: 'tcp', ports: [32400], icon: 'mdi-plex', category: 'web' },
  { name: 'netbox', title: 'NetBox', transport: 'tcp', ports: [443], icon: 'mdi-lan', category: 'web' },
  // Data
  { name: 'postgresql', title: 'PostgreSQL', transport: 'tcp', ports: [5432], icon: 'mdi-database', category: 'data' },
  { name: 'mysql', title: 'MySQL / MariaDB', transport: 'tcp', ports: [3306], icon: 'mdi-database', category: 'data' },
  { name: 'redis', title: 'Redis', transport: 'tcp', ports: [6379], icon: 'mdi-database-clock-outline', category: 'data' },
  { name: 'mongodb', title: 'MongoDB', transport: 'tcp', ports: [27017], icon: 'mdi-leaf', category: 'data' },
  { name: 'influxdb', title: 'InfluxDB', transport: 'tcp', ports: [8086], icon: 'mdi-chart-timeline-variant', category: 'data' },
  { name: 'elasticsearch', title: 'Elasticsearch', transport: 'tcp', ports: [9200], icon: 'mdi-magnify', category: 'data' },
  { name: 'mosquitto', title: 'Mosquitto (MQTT)', transport: 'tcp', ports: [1883, 8883], icon: 'mdi-access-point', category: 'data' },
  { name: 'rabbitmq', title: 'RabbitMQ', transport: 'tcp', ports: [5672], icon: 'mdi-rabbit', category: 'data' },
  { name: 'kafka', title: 'Kafka', transport: 'tcp', ports: [9092], icon: 'mdi-transit-connection-variant', category: 'data' },
  { name: 'minio', title: 'MinIO (S3)', transport: 'tcp', ports: [9000], icon: 'mdi-bucket-outline', category: 'data' },
  { name: 'smb', title: 'SMB share', transport: 'tcp', ports: [445], icon: 'mdi-folder-network-outline', category: 'data' },
  { name: 'nfs', title: 'NFS', transport: 'tcp', ports: [2049], icon: 'mdi-folder-network-outline', category: 'data' },
  // Monitoring
  { name: 'grafana', title: 'Grafana', transport: 'tcp', ports: [3000], icon: 'mdi-chart-areaspline', category: 'monitoring' },
  { name: 'prometheus', title: 'Prometheus', transport: 'tcp', ports: [9090], icon: 'mdi-fire', category: 'monitoring' },
  { name: 'node-exporter', title: 'Node exporter', transport: 'tcp', ports: [9100], icon: 'mdi-export', category: 'monitoring' },
  { name: 'loki', title: 'Loki', transport: 'tcp', ports: [3100], icon: 'mdi-text-box-search-outline', category: 'monitoring' },
  { name: 'uptime-kuma', title: 'Uptime Kuma', transport: 'tcp', ports: [3001], icon: 'mdi-heart-pulse', category: 'monitoring' },
  { name: 'zabbix', title: 'Zabbix server', transport: 'tcp', ports: [10051], icon: 'mdi-monitor-dashboard', category: 'monitoring' },
  { name: 'syslog', title: 'Syslog', transport: 'udp', ports: [514], icon: 'mdi-text-box-outline', category: 'monitoring' },
  // Infrastructure
  { name: 'ssh', title: 'SSH', transport: 'tcp', ports: [22], icon: 'mdi-console', category: 'infra' },
  { name: 'rdp', title: 'Remote Desktop', transport: 'tcp', ports: [3389], icon: 'mdi-remote-desktop', category: 'infra' },
  { name: 'dns', title: 'DNS', transport: 'udp', ports: [53], icon: 'mdi-dns-outline', category: 'infra' },
  { name: 'pihole', title: 'Pi-hole', transport: 'udp', ports: [53], icon: 'mdi-shield-off-outline', category: 'infra' },
  { name: 'adguard', title: 'AdGuard Home', transport: 'udp', ports: [53], icon: 'mdi-shield-check-outline', category: 'infra' },
  { name: 'ntp', title: 'NTP', transport: 'udp', ports: [123], icon: 'mdi-clock-outline', category: 'infra' },
  { name: 'dhcp', title: 'DHCP', transport: 'udp', ports: [67], icon: 'mdi-ip-network-outline', category: 'infra' },
  { name: 'ldaps', title: 'LDAP (TLS)', transport: 'tcp', ports: [636], icon: 'mdi-account-key-outline', category: 'infra' },
  { name: 'smtp', title: 'SMTP', transport: 'tcp', ports: [25, 587], icon: 'mdi-email-outline', category: 'infra' },
  { name: 'imaps', title: 'IMAP (TLS)', transport: 'tcp', ports: [993], icon: 'mdi-email-open-outline', category: 'infra' },
  { name: 'proxmox', title: 'Proxmox VE', transport: 'tcp', ports: [8006], icon: 'mdi-server-network', category: 'infra' },
  { name: 'proxmox-backup', title: 'Proxmox Backup Server', transport: 'tcp', ports: [8007], icon: 'mdi-backup-restore', category: 'infra' },
  { name: 'portainer', title: 'Portainer', transport: 'tcp', ports: [9443], icon: 'mdi-docker', category: 'infra' },
  { name: 'kubernetes-api', title: 'Kubernetes API', transport: 'tcp', ports: [6443], icon: 'mdi-kubernetes', category: 'infra' },
  { name: 'snmp', title: 'SNMP', transport: 'udp', ports: [161], icon: 'mdi-lan-pending', category: 'infra' },
  // Home automation
  { name: 'home-assistant', title: 'Home Assistant', transport: 'tcp', ports: [8123], icon: 'mdi-home-assistant', category: 'home' },
  { name: 'node-red', title: 'Node-RED', transport: 'tcp', ports: [1880], icon: 'mdi-sitemap-outline', category: 'home' },
  { name: 'zigbee2mqtt', title: 'Zigbee2MQTT', transport: 'tcp', ports: [8080], icon: 'mdi-zigbee', category: 'home' },
];

export const TEMPLATE_CATEGORIES: Array<[ServiceTemplate['category'], string]> = [
  ['proxy', 'Proxy & tunnel'],
  ['web', 'Web apps'],
  ['data', 'Data'],
  ['monitoring', 'Monitoring'],
  ['infra', 'Infrastructure'],
  ['home', 'Home automation'],
];

/** Templates matching a search text (name, title or port). */
export function searchTemplates(query: string, category: ServiceTemplate['category'] | null = null): ServiceTemplate[] {
  const q = query.trim().toLowerCase();
  return SERVICE_TEMPLATES.filter((tpl) => (!category || tpl.category === category) && (
    !q
    || tpl.name.includes(q)
    || tpl.title.toLowerCase().includes(q)
    || tpl.ports.some((p) => String(p) === q)
  ));
}

/** The template a service name belongs to, e.g. "traefik" or "traefik-internal" -> Traefik. */
export function templateForName(name: string): ServiceTemplate | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return SERVICE_TEMPLATES.find((tpl) => n === tpl.name || n.startsWith(`${tpl.name}-`) || n.startsWith(`${tpl.name} `)
    || n === tpl.title.toLowerCase()) ?? null;
}

/** Names that suggest a reverse proxy or tunnel endpoint (connection kind "proxy"). */
const PROXY_WORDS = ['traefik', 'nginx', 'caddy', 'haproxy', 'pangolin', 'envoy', 'proxy', 'ingress', 'gateway', 'load balancer', 'loadbalancer', 'cloudflared'];

export function looksLikeProxy(...names: Array<string | null | undefined>): boolean {
  return names.some((name) => {
    const n = (name ?? '').toLowerCase();
    return !!n && PROXY_WORDS.some((w) => n.includes(w));
  });
}
