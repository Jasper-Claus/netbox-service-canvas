import { useEffect, useMemo, useState } from 'react';
import type { BriefObject } from '../api';
import { useEditor } from '../context';
import { APPLICATION_LABEL, isCustomObjectKey, makeKey } from '../graph';
import { t } from '../i18n';

export const DRAG_MIME = 'application/x-nsc-object-key';

/** `params`: extra list filters, e.g. only VIPs; `full`: load the full representation (for the second line). */
type TypeSpec = { label: string; title: string; icon: string; params?: Record<string, string>; full?: boolean };
const TYPES: TypeSpec[] = [
  { label: 'dcim.device', title: 'Devices', icon: 'mdi-server' },
  { label: 'virtualization.virtualmachine', title: 'VMs', icon: 'mdi-monitor' },
  { label: 'virtualization.cluster', title: 'Clusters', icon: 'mdi-server-network' },
  { label: 'ipam.service', title: 'Services', icon: 'mdi-cog-outline', full: true },
  { label: APPLICATION_LABEL, title: 'Apps', icon: 'mdi-apps' },
  { label: 'ipam.prefix', title: 'Prefixes', icon: 'mdi-ip-network-outline' },
  { label: 'ipam.vlan', title: 'VLANs', icon: 'mdi-lan' },
  { label: 'ipam.ipaddress', title: 'VIPs', icon: 'mdi-scale-balance', params: { role: 'vip' }, full: true },
  { label: 'circuits.circuit', title: 'Circuits', icon: 'mdi-transit-connection-variant' },
  { label: 'netbox_service_canvas.canvas', title: 'Canvases', icon: 'mdi-open-in-app' },
];

/** NetBox pages for objects the editor cannot create itself (they need site, role, type …). */
const CORE_ADD_PAGES: Record<string, { path: string; title: string }> = {
  'dcim.device': { path: 'dcim/devices/add/', title: 'Device' },
  'virtualization.virtualmachine': { path: 'virtualization/virtual-machines/add/', title: 'VM' },
};

interface Props {
  placed: Set<string>;
  onAdd: (key: string) => void;
  onNewService: () => void;
  onNewApplication: () => void;
  onAddNote: () => void;
  canEdit: boolean;
}

type Result = BriefObject & {
  parent?: { display?: string } | null;
  protocol?: { label?: string };
  ports?: number[] | null;
  port_mappings?: string[]; // NetBox 4.7+, e.g. ["tcp/80", "udp/53"]
  status?: { label?: string } | string;
  version?: string;
  description?: string;
  vid?: number;
  vrf?: { display?: string } | null;
  dns_name?: string;
  provider?: { display?: string } | null;
};

function secondLine(type: string, r: Result): string {
  if (type === 'ipam.service') {
    const ports = r.ports?.length
      ? `${r.protocol?.label ?? ''} ${r.ports.join(', ')}`
      : (r.port_mappings ?? []).join(', ').toUpperCase();
    return `${ports}${r.parent?.display ? ` · ${r.parent.display}` : ''}`.trim();
  }
  if (type === APPLICATION_LABEL) {
    const status = typeof r.status === 'object' ? r.status?.label : r.status;
    return [r.version ? `v${r.version}` : '', status ?? ''].filter(Boolean).join(' · ');
  }
  if (type === 'ipam.vlan') {
    return [r.vid !== undefined ? `VLAN ${r.vid}` : '', r.description ?? ''].filter(Boolean).join(' · ');
  }
  if (type === 'ipam.ipaddress') {
    return [r.dns_name ?? '', r.description ?? ''].filter(Boolean).join(' · ');
  }
  if (type === 'virtualization.cluster') {
    const c = r as { type?: { display?: string }; virtualmachine_count?: number };
    return [c.type?.display ?? '', c.virtualmachine_count !== undefined ? `${c.virtualmachine_count} VMs` : '',
      r.description ?? ''].filter(Boolean).join(' · ');
  }
  if (isCustomObjectKey(type)) {
    // What it belongs to, e.g. the cluster: every cluster has a namespace "default"
    return Object.entries(r)
      .filter(([k, v]) => k !== 'owner' && v && typeof v === 'object' && 'display' in v)
      .map(([, v]) => String((v as { display: unknown }).display)).join(' · ');
  }
  if (type === 'circuits.circuit') {
    return [r.provider?.display ?? '', r.description ?? ''].filter(Boolean).join(' · ');
  }
  if (type === 'netbox_endpoints.endpoint') {
    const ep = r as { endpoint_type?: { display?: string }; mac_address?: string };
    return [ep.endpoint_type?.display ?? '', ep.mac_address ?? '', r.description ?? ''].filter(Boolean).join(' · ');
  }
  if (type === 'netbox_vitalqip.dnsrecord') {
    // display is already "name TYPE"
    return [(r as { target?: string }).target ?? '', r.description ?? ''].filter(Boolean).join(' · ');
  }
  if (type === 'ipam.prefix') {
    return [r.vrf?.display ?? '', r.description ?? ''].filter(Boolean).join(' · ');
  }
  return typeof r.description === 'string' ? r.description : '';
}

export function Sidebar({ placed, onAdd, onNewService, onNewApplication, onAddNote, canEdit }: Props) {
  const { api, perms, readOnly, netboxBase } = useEditor();
  // Types of other installed plugins (e.g. DNS records of netbox-vitalqip) after the built-in ones
  const types = useMemo<TypeSpec[]>(
    () => [...TYPES, ...api.extraTypes.map((e) => ({ label: e.label, title: e.title, icon: e.icon }))],
    [api],
  );
  // Reload the list when the user comes back from a NetBox tab (e.g. after creating a device there)
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const onFocus = () => setReload((r) => r + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  const [type, setType] = useState(TYPES[0].label);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const icon = types.find((ty) => ty.label === type)?.icon ?? 'mdi-shape-outline';

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      // Services are loaded in full representation to show their parent
      const spec = types.find((ty) => ty.label === type);
      api.search(type, q, 30, { ...(spec?.full ? { brief: undefined } : {}), ...(spec?.params ?? {}) })
        .then((data) => {
          if (cancelled) return;
          setResults(data.results as Result[]);
          setCount(data.count);
          setError(null);
        })
        .catch((e: Error) => !cancelled && setError(e.message))
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, type, q, reload, types]);

  const showDeviceButton = !readOnly && perms.add_device;
  const showVmButton = !readOnly && perms.add_virtualmachine;
  const showServiceButton = !readOnly && perms.add_service;
  const showAppButton = !readOnly && perms.add_application;
  const showNoteButton = !readOnly && perms.edit_notes;

  return (
    <aside className="nsc-sidebar">
      <div className="nsc-sidebar-head">
        <div className="nsc-type-grid" role="tablist" aria-label={t('Object type')}>
          {types.map((ty) => (
            <button
              key={ty.label}
              type="button"
              role="tab"
              aria-selected={type === ty.label}
              className={type === ty.label ? 'active' : ''}
              onClick={() => setType(ty.label)}
            >
              <i className={`mdi ${ty.icon}`} />
              <span>{t(ty.title)}</span>
            </button>
          ))}
        </div>
        <div className="nsc-search">
          <i className="mdi mdi-magnify" />
          <input
            type="search"
            className="form-control"
            placeholder={t('Search…')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {canEdit && <div className="nsc-sidebar-hint">{t('Drag onto the canvas or add with')} <i className="mdi mdi-plus" /></div>}
      </div>
      <div className="nsc-sidebar-list">
        {error && <div className="text-danger small p-2">{error}</div>}
        {!error && !loading && results.length === 0 && <div className="text-muted small p-3 text-center">{t('No results')}</div>}
        {results.filter((r) => !(type === 'netbox_service_canvas.canvas' && r.id === api.canvasId)).map((r) => {
          const key = makeKey(type, r.id);
          const isPlaced = placed.has(key);
          const draggable = canEdit && !isPlaced;
          const sub = secondLine(type, r);
          return (
            <div
              key={key}
              className={`nsc-sidebar-item${isPlaced ? ' placed' : ''}${draggable ? ' draggable' : ''}`}
              draggable={draggable}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_MIME, key);
                e.dataTransfer.effectAllowed = 'move';
              }}
              title={isPlaced ? t('Already on the canvas') : r.display}
            >
              <span className="nsc-sidebar-item-icon"><i className={`mdi ${(!isCustomObjectKey(key) && (r as { icon?: string }).icon) || icon}`} /></span>
              <div className="nsc-sidebar-item-text">
                <div className="text-truncate fw-medium">{typeof r.name === 'string' && r.name ? r.name : r.display}</div>
                {sub && <div className="small text-muted text-truncate">{sub}</div>}
              </div>
              {isPlaced ? (
                <i className="mdi mdi-check-circle text-success" title={t('Already on the canvas')} />
              ) : (
                canEdit && (
                  <button type="button" className="btn btn-sm btn-ghost-primary nsc-sidebar-add" onClick={() => onAdd(key)} title={t('Add to canvas')}>
                    <i className="mdi mdi-plus" />
                  </button>
                )
              )}
            </div>
          );
        })}
        {count > results.length && (
          <div className="text-muted small p-2 text-center">
            {t('{shown} of {count}, refine your search', { shown: results.length, count })}
          </div>
        )}
      </div>
      {(showDeviceButton || showVmButton || showServiceButton || showAppButton || showNoteButton) && (
        <div className="nsc-sidebar-foot">
          <div className="nsc-sidebar-foot-title">
            {t('Create new')}
            <button
              type="button"
              className="nsc-help-toggle"
              aria-expanded={help}
              onClick={() => setHelp((h) => !h)}
              title={t('What is the difference?')}
            >
              <i className="mdi mdi-help-circle-outline" />
            </button>
          </div>
          {help && (
            <div className="nsc-help">
              <p><i className="mdi mdi-server" /> <strong>Device / VM</strong>: {t('the machine, e.g. nas.')}</p>
              <p>
                <i className="mdi mdi-cog-outline" /> <strong>Service</strong>:{' '}
                {t('one port on exactly one host, e.g. grafana, TCP 3000 on nas. This is the NetBox object "Service".')}
              </p>
              <p>
                <i className="mdi mdi-apps" /> <strong>Application</strong>:{' '}
                {t('the software as a whole, optional. E.g. Grafana = web UI service + database service, possibly on several hosts. For simple cases a service is enough; you can create the application together with the service.')}
              </p>
            </div>
          )}
          <div className="nsc-create-grid">
            {showDeviceButton && (
              <a
                className="btn btn-outline-secondary"
                href={`${netboxBase}${CORE_ADD_PAGES['dcim.device'].path}`}
                target="_blank"
                rel="noreferrer"
                title={t('Opens the NetBox form in a new tab. Then search for it here and drag it in.')}
              >
                <i className="mdi mdi-server" /> Device <i className="mdi mdi-open-in-new small" />
              </a>
            )}
            {showVmButton && (
              <a
                className="btn btn-outline-secondary"
                href={`${netboxBase}${CORE_ADD_PAGES['virtualization.virtualmachine'].path}`}
                target="_blank"
                rel="noreferrer"
                title={t('Opens the NetBox form in a new tab. Then search for it here and drag it in.')}
              >
                <i className="mdi mdi-monitor" /> VM <i className="mdi mdi-open-in-new small" />
              </a>
            )}
            {showServiceButton && (
              <button type="button" className="btn btn-outline-primary" onClick={onNewService} title={t('Port/protocol on a host')}>
                <i className="mdi mdi-cog-outline" /> Service
              </button>
            )}
            {showAppButton && (
              <button type="button" className="btn btn-outline-primary" onClick={onNewApplication} title={t('Software made of one or more services')}>
                <i className="mdi mdi-apps" /> Application
              </button>
            )}
            {showNoteButton && (
              <button type="button" className="btn btn-outline-secondary" onClick={onAddNote}>
                <i className="mdi mdi-note-outline" /> {t('Note')}
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
