import { PORT_ENDPOINTS, type CableRecord, type PortRecord, type PortType, type WirelessRecord } from './cables';
import type {
  CanvasFooter, EditorConfig, ExtraType, GraphResponse, Hop, LayoutPayload, ObjectDescriptor, RevisionBrief, RevisionDiff,
} from './types';
import type { ImportSummary } from './components/ImportModal';
import type { ReplaceResult } from './components/ReplaceModal';

declare global {
  interface Window {
    CSRF_TOKEN?: string;
  }
}

export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, body: unknown) {
    super(ApiError.format(status, body));
    this.status = status;
    this.body = body;
  }

  static format(status: number, body: unknown): string {
    if (body && typeof body === 'object') {
      const parts: string[] = [];
      for (const [field, value] of Object.entries(body as Record<string, unknown>)) {
        const text = Array.isArray(value) ? value.map(String).join(' ') : typeof value === 'object' ? JSON.stringify(value) : String(value);
        parts.push(field === 'detail' || field === 'non_field_errors' ? text : `${field}: ${text}`);
      }
      if (parts.length) return parts.join(' · ');
    }
    return `HTTP ${status}`;
  }
}

function csrfToken(): string {
  if (window.CSRF_TOKEN) return window.CSRF_TOKEN;
  const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  if (match) return decodeURIComponent(match[1]);
  const input = document.querySelector<HTMLInputElement>('input[name=csrfmiddlewaretoken]');
  return input?.value ?? '';
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRFToken'] = csrfToken();
  const response = await fetch(url, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text.slice(0, 200) };
  }
  if (!response.ok) throw new ApiError(response.status, data);
  return data as T;
}

function query(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}

export interface ListResponse<T> {
  count: number;
  next: string | null;
  results: T[];
}

export interface BriefObject {
  id: number;
  display: string;
  name?: string;
  url?: string;
  description?: string;
}

/** Core NetBox API list endpoints, relative to the API root, by "app.model" label. */
export const CORE_ENDPOINTS: Record<string, string> = {
  'dcim.device': 'dcim/devices/',
  'virtualization.virtualmachine': 'virtualization/virtual-machines/',
  'ipam.service': 'ipam/services/',
  'dcim.interface': 'dcim/interfaces/',
  'virtualization.vminterface': 'virtualization/interfaces/',
  'ipam.vlan': 'ipam/vlans/',
  'ipam.vrf': 'ipam/vrfs/',
  'ipam.prefix': 'ipam/prefixes/',
  'ipam.ipaddress': 'ipam/ip-addresses/',
  'vpn.tunnel': 'vpn/tunnels/',
  'circuits.circuit': 'circuits/circuits/',
  'dcim.site': 'dcim/sites/',
  'virtualization.cluster': 'virtualization/clusters/',
  'extras.tag': 'extras/tags/',
};

/** This plugin's own list endpoints, relative to the plugin API root. */
export const PLUGIN_ENDPOINTS: Record<string, string> = {
  'netbox_service_canvas.application': 'applications/',
  'netbox_service_canvas.canvas': 'canvases/',
};

export interface ApplicationData {
  name?: string;
  status?: string;
  /** high, medium, low or empty. */
  criticality?: string;
  version?: string;
  icon?: string;
  web_url?: string;
  description?: string;
  services?: number[];
}

export class Api {
  private root: string;
  private plugin: string;
  /** Node types of other installed plugins (editor config `extra_types`). */
  readonly extraTypes: ExtraType[];
  readonly canvasId: number;

  constructor(config: EditorConfig) {
    this.root = config.urls.api;
    this.extraTypes = config.extra_types ?? [];
    this.plugin = config.urls.plugin_api;
    this.canvasId = config.canvas.id;
  }

  private canvasUrl(suffix: string, params: Record<string, string | undefined> = {}) {
    return `${this.plugin}canvases/${this.canvasId}/${suffix}${query(params)}`;
  }

  graph(include: string[] = []) {
    return request<GraphResponse>('GET', this.canvasUrl('graph/', { include: include.join(',') || undefined }));
  }

  /** Canvas assistant: objects of a site, cluster and/or tag, and the band (site) of every host. */
  scaffold(params: { site_id?: number; cluster_id?: number; tag_id?: number; services: boolean; applications: boolean }) {
    return request<{ objects: Record<string, ObjectDescriptor>; bands: Record<string, string>; truncated: boolean }>(
      'GET',
      this.canvasUrl('scaffold/', {
        site_id: params.site_id?.toString(), cluster_id: params.cluster_id?.toString(), tag_id: params.tag_id?.toString(),
        services: params.services ? undefined : '0', applications: params.applications ? undefined : '0',
      }),
    );
  }

  missing(include: string[] = []) {
    return request<{ objects: Record<string, ObjectDescriptor> }>(
      'GET',
      this.canvasUrl('missing/', { include: include.join(',') || undefined }),
    );
  }

  /** Download URL of the YAML export of this canvas. */
  exportUrl() {
    return this.canvasUrl('export/');
  }

  /** Turn the footer (title block) on or off; returns its new contents (null = off). */
  async setShowFooter(show: boolean) {
    const canvas = await request<{ footer: CanvasFooter | null }>('PATCH', this.canvasUrl(''), { show_footer: show });
    return canvas.footer;
  }

  /** Save the canvas as its next revision; returns the revision and the footer with it. */
  async saveRevision(note: string) {
    const revision = await request<{ id: number; number: number }>('POST', `${this.plugin}canvas-revisions/`, {
      canvas: this.canvasId, note,
    });
    const canvas = await request<{ footer: CanvasFooter | null }>('GET', this.canvasUrl(''));
    return { number: revision.number, footer: canvas.footer };
  }

  importYaml(yaml: string, dryRun: boolean) {
    return request<ImportSummary>('POST', this.canvasUrl('import/'), { yaml, dry_run: dryRun });
  }

  /** Revisions of this canvas, newest first. */
  async listRevisions() {
    const page = await request<{ results: RevisionBrief[] }>(
      'GET', `${this.plugin}canvas-revisions/${query({ canvas_id: this.canvasId, ordering: '-number', limit: 200 })}`,
    );
    return page.results;
  }

  /** Differences between a revision and the canvas now, or a later revision. */
  compareRevision(id: number, to?: number) {
    return request<RevisionDiff>('GET', `${this.plugin}canvas-revisions/${id}/compare/${query({ to })}`);
  }

  /** Data check fix: tag an object of this canvas as VPN network ("overlay") or as "no backup needed". */
  markObject(key: string, mark: 'overlay' | 'no-backup') {
    return request<{ object: ObjectDescriptor | null }>('POST', this.canvasUrl('mark-object/'), { object: key, mark });
  }

  replaceObject(old: string, replacement: string, everywhere: boolean) {
    return request<ReplaceResult>('POST', this.canvasUrl('replace-object/'), { old, new: replacement, everywhere });
  }

  saveLayout(payload: LayoutPayload) {
    return request<GraphResponse & {
      created_groups: Record<string, number>;
      created_nodes: Record<string, number>;
      created_notes: Record<string, number>;
      updated: number;
      deleted: number;
    }>('PUT', this.canvasUrl('layout/'), payload);
  }

  /** List URL for an "app.model" label (NetBox core or this plugin). */
  listUrl(label: string): string {
    const extra = this.extraTypes.find((e) => e.label === label);
    if (extra) return extra.list_url;
    if (PLUGIN_ENDPOINTS[label]) return `${this.plugin}${PLUGIN_ENDPOINTS[label]}`;
    return `${this.root}${CORE_ENDPOINTS[label]}`;
  }

  search(label: string, q: string, limit = 25, extra: Record<string, string | number | undefined> = {}) {
    return request<ListResponse<BriefObject>>(
      'GET',
      `${this.listUrl(label)}${query({ q, limit, brief: 1, ordering: 'name', ...extra })}`,
    );
  }

  /** Searches "app.model" objects without `ordering` (not every model has a name field). */
  searchAny(label: string, q: string, limit = 25) {
    return request<ListResponse<BriefObject>>('GET', `${this.listUrl(label)}${query({ q, limit, brief: 1 })}`);
  }

  /** NetBox cables by id (full objects with terminations). */
  async cables(ids: number[]) {
    if (!ids.length) return [];
    const params = ids.map((id) => `id=${id}`).join('&');
    const list = await request<ListResponse<CableRecord>>('GET', `${this.root}dcim/cables/?${params}&limit=${ids.length}`);
    return list.results;
  }

  /** Ports of one type of a device (interfaces, front or rear ports). */
  async ports(type: PortType, deviceId: number) {
    const list = await request<ListResponse<PortRecord>>(
      'GET', `${this.root}${PORT_ENDPOINTS[type]}${query({ device_id: deviceId, limit: 1000 })}`,
    );
    return list.results;
  }

  updateCable(id: number, data: Record<string, unknown>) {
    return request<CableRecord>('PATCH', `${this.root}dcim/cables/${id}/`, data);
  }

  createCable(data: Record<string, unknown>) {
    return request<CableRecord>('POST', `${this.root}dcim/cables/`, data);
  }

  /** NetBox wireless links by id. */
  async wirelessLinks(ids: number[]) {
    if (!ids.length) return [];
    const params = ids.map((id) => `id=${id}`).join('&');
    const list = await request<ListResponse<WirelessRecord>>(
      'GET', `${this.root}wireless/wireless-links/?${params}&limit=${ids.length}`,
    );
    return list.results;
  }

  updateWirelessLink(id: number, data: Record<string, unknown>) {
    return request<WirelessRecord>('PATCH', `${this.root}wireless/wireless-links/${id}/`, data);
  }

  createWirelessLink(data: Record<string, unknown>) {
    return request<WirelessRecord>('POST', `${this.root}wireless/wireless-links/`, data);
  }

  updateService(id: number, data: Record<string, unknown>) {
    return request<{ id: number }>('PATCH', `${this.root}ipam/services/${id}/`, data);
  }

  createApplication(data: ApplicationData) {
    return request<{ id: number }>('POST', `${this.plugin}applications/`, data);
  }

  getApplication(id: number) {
    return request<Omit<ApplicationData, 'services'> & { id: number; services: BriefObject[] }>(
      'GET', `${this.plugin}applications/${id}/`,
    );
  }

  updateApplication(id: number, data: ApplicationData) {
    return request<{ id: number }>('PATCH', `${this.plugin}applications/${id}/`, data);
  }

  createService(data: {
    parent_object_type: string;
    parent_object_id: number;
    name: string;
    protocol: string;
    ports: number[];
    description?: string;
  }) {
    return request<{ id: number }>('POST', `${this.root}ipam/services/`, data);
  }

  setServiceParent(serviceId: number, parentType: string, parentId: number) {
    return request<{ id: number }>('PATCH', `${this.root}ipam/services/${serviceId}/`, {
      parent_object_type: parentType,
      parent_object_id: parentId,
    });
  }

  createConnection(data: Record<string, unknown>) {
    return request<{ id: number }>('POST', `${this.plugin}connections/`, data);
  }

  updateConnection(id: number, data: Record<string, unknown>) {
    return request<{ id: number }>('PATCH', `${this.plugin}connections/${id}/`, data);
  }

  deleteConnection(id: number) {
    return request<void>('DELETE', `${this.plugin}connections/${id}/`);
  }

  hops(connectionId: number) {
    return request<ListResponse<Hop>>(
      'GET',
      `${this.plugin}connection-hops/${query({ connection_id: connectionId, limit: 1000 })}`,
    );
  }

  addHop(connectionId: number, objectType: string, objectId: number, note: string) {
    return request<Hop>('POST', `${this.plugin}connection-hops/`, {
      connection: connectionId,
      object_type: objectType,
      object_id: objectId,
      note,
    });
  }

  updateHop(id: number, data: Record<string, unknown>) {
    return request<Hop>('PATCH', `${this.plugin}connection-hops/${id}/`, data);
  }

  deleteHop(id: number) {
    return request<void>('DELETE', `${this.plugin}connection-hops/${id}/`);
  }

  reorderHops(connectionId: number, hopIds: number[]) {
    return request<Hop[]>('POST', `${this.plugin}connections/${connectionId}/reorder-hops/`, { hops: hopIds });
  }
}
