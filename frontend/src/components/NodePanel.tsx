import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api';
import { APPLICATION_CRITICALITIES, APPLICATION_STATUSES, LINE_COLORS, SERVICE_TRANSPORTS } from '../choices';
import { useEditor } from '../context';
import { controlPlaneTolerance, flowLabel } from '../graph';
import { NO_CONNECTION_TYPES, type Cable, type ClusterMembers, type Flow, type ObjectDescriptor, type Portal } from '../types';
import { parsePorts } from '../util';
import { MultiObjectPicker } from './ObjectPicker';
import { nodeIcon, nodeTypeLabel, statusColorVar } from './ObjectNode';
import { IconPicker } from './IconPicker';
import { t } from '../i18n';

interface Props {
  desc: ObjectDescriptor;
  flows: Flow[];
  /** Connections to objects on linked canvases (drawn to a canvas link box). */
  portals?: Portal[];
  /** Cables of the physical layer (only shown for devices). */
  cables: Cable[];
  /** Clusters: their hosts/nodes and VMs/workloads on this canvas. */
  members?: ClusterMembers;
  describe: (key: string) => ObjectDescriptor | null;
  layoutEditable: boolean;
  /** Networks: colour (rrggbb) of the node and its "member of" lines on this canvas; empty = default. */
  networkColor?: string;
  onNetworkColor?: (color: string) => void;
  impactActive: boolean;
  /** Number of objects in the current failure scenario. */
  scenarioSize?: number;
  /** Add this object to the running failure scenario (several failures at once). */
  onAddToImpact?: () => void;
  /** Open the proxy assistant (shown for reverse proxies). */
  onProxyWizard?: () => void;
  onClose: () => void;
  /** Reload descriptors and edges after the object was changed in NetBox. */
  onChanged: () => void;
  onRemove: () => void;
  onSelectFlow: (id: number) => void;
  /** Jump to another object on the canvas. */
  onSelectObject: (key: string) => void;
  onToggleImpact: () => void;
  onNewService: () => void;
  /** Replace the object behind the node (shown when the layout is editable). */
  onReplace: () => void;
}

/** One-line explanation of each object type, shown in the panel. */
const TYPE_HINTS: Record<string, string> = {
  device: 'Physical device from NetBox (DCIM).',
  virtualmachine: 'Virtual machine from NetBox.',
  service: 'A port/protocol on exactly one host (NetBox service).',
  application: 'Software as a whole, made of one or more services.',
  prefix: 'IP network from NetBox. Devices and VMs with an IP address in it are linked automatically.',
  vlan: 'VLAN from NetBox. Devices and VMs with an interface in it are linked automatically.',
  ipaddress: 'IP address from NetBox, e.g. a load balancer VIP. It runs on the device or VM it is configured on.',
  circuit: 'Circuit from NetBox (provider, type and circuit ID). Draw connections to it or use it as a hop.',
  dnsrecord: 'DNS record (netbox-vitalqip, synced from QIP), e.g. a CNAME for a GSLB name. Linked to the IP addresses (VIPs) it resolves to; unreachable once all of them are down.',
  endpoint: 'Endpoint (netbox-endpoints), e.g. a badge, phone or operator PC. Can be a connection source or target; a wired endpoint is drawn on the switch it is plugged into and fails with it.',
  cluster: 'Virtualization cluster from NetBox (VMware, Proxmox, …). Its hosts and VMs are linked automatically. VMs without a fixed host keep running while at least one host of the cluster is up (degraded).',
  k8snode: 'Kubernetes node kept as a custom object in NetBox. It fails with the device or VM it runs on.',
  workload: 'Kubernetes namespace or workload kept as a custom object in NetBox. It keeps running while at least one worker node is up (degraded).',
  canvas: 'Link to another canvas. Double-click to open it. Connections to objects that are only on that canvas are drawn to this node.',
};

const K8S_CLUSTER_HINT = 'Kubernetes cluster. Its nodes, namespaces and applications are linked automatically. Workloads keep running while at least one worker node is up (degraded); losing the majority of the control plane also counts as degraded.';

function typeHint(desc: ObjectDescriptor): string {
  return t(desc.cluster?.kubernetes ? K8S_CLUSTER_HINT : TYPE_HINTS[desc.type]);
}

/** Members of a Kubernetes cluster on the canvas, as links; long lists start folded. */
function MemberList({ title, keys, describe, onSelect }: {
  title: string; keys: string[]; describe: Props['describe']; onSelect: (key: string) => void;
}) {
  if (!keys.length) return null;
  const items = keys.map((key) => ({ key, desc: describe(key) }))
    .sort((a, b) => (a.desc?.name ?? a.key).localeCompare(b.desc?.name ?? b.key, undefined, { numeric: true }));
  return (
    <details className="mb-2" open={items.length <= 10}>
      <summary className="nsc-panel-subtitle">{title} ({items.length})</summary>
      <div className="list-group list-group-flush">
        {items.map(({ key, desc }) => (
          <button key={key} type="button" className="list-group-item list-group-item-action nsc-conn-item" onClick={() => onSelect(key)}>
            <i className={`mdi ${desc ? nodeIcon(desc) : 'mdi-help-circle-outline'}`} />
            <span className="flex-grow-1 min-w-0 text-truncate">{desc?.name ?? key}</span>
            <i className="mdi mdi-chevron-right text-muted" />
          </button>
        ))}
      </div>
    </details>
  );
}

function editUrl(desc: ObjectDescriptor): string {
  const back = `${window.location.pathname}${window.location.search}`;
  return `${desc.url}edit/?return_url=${encodeURIComponent(back)}`;
}

function ServiceEditor({ desc, onChanged }: { desc: ObjectDescriptor; onChanged: () => void }) {
  const { api, notify } = useEditor();
  const service = desc.service!;
  const initial = { name: desc.name, protocol: service.protocol, ports: service.ports.join(', ') };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setForm({ name: desc.name, protocol: service.protocol, ports: service.ports.join(', ') }), [desc, service]);

  const ports = parsePorts(form.ports);
  const dirty = form.name !== initial.name || form.protocol !== initial.protocol || form.ports !== initial.ports;
  const valid = form.name.trim() !== '' && (service.multi_protocol || ports !== null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      // A service with several protocols (NetBox 4.7+) cannot be written in the single-protocol form:
      // only rename it here, the ports are edited in NetBox.
      await api.updateService(desc.id, service.multi_protocol
        ? { name: form.name.trim() }
        : { name: form.name.trim(), protocol: form.protocol, ports });
      notify(t('Service saved.'), 'success');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset disabled={busy}>
      <div className="mb-2">
        <label className="form-label small" htmlFor="nsc-node-svc-name">Name</label>
        <input id="nsc-node-svc-name" className="form-control form-control-sm" value={form.name} maxLength={100}
          onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </div>
      {service.multi_protocol ? (
        <p className="small text-muted mb-2">
          {service.ports_label}<br />{t('Several protocols: edit the ports in NetBox.')}
        </p>
      ) : (<>
      <div className="mb-2">
        <span className="form-label small d-block">{t('Protocol')}</span>
        <div className="nsc-segmented nsc-segmented-sm">
          {SERVICE_TRANSPORTS.map(([v, l]) => (
            <button key={v} type="button" className={form.protocol === v ? 'active' : ''} onClick={() => setForm({ ...form, protocol: v })}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-2">
        <label className="form-label small" htmlFor="nsc-node-svc-ports">Ports</label>
        <input id="nsc-node-svc-ports" className={`form-control form-control-sm${ports ? '' : ' is-invalid'}`} value={form.ports}
          onChange={(e) => setForm({ ...form, ports: e.target.value })} />
      </div>
      </>)}
      {error && <div className="alert alert-danger py-1 small">{error}</div>}
      <button type="button" className="btn btn-sm btn-primary" disabled={!dirty || !valid} onClick={save}>
        <i className="mdi mdi-content-save-outline" /> {t('Save')}
      </button>
    </fieldset>
  );
}

function ApplicationEditor({ desc, onChanged }: { desc: ObjectDescriptor; onChanged: () => void }) {
  const { api, notify } = useEditor();
  const [form, setForm] = useState<{
    name: string; status: string; criticality: string; version: string; icon: string; web_url: string;
    description: string;
    services: Array<{ id: number; display: string }>;
    cluster: Array<{ id: number; display: string }>;
  } | null>(null);
  const [initial, setInitial] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.getApplication(desc.id)
      .then((app) => {
        if (cancelled) return;
        const loaded = {
          name: app.name ?? '',
          status: typeof app.status === 'object' && app.status !== null
            ? (app.status as { value: string }).value : String(app.status ?? 'active'),
          criticality: typeof app.criticality === 'object' && app.criticality !== null
            ? (app.criticality as { value: string }).value : String(app.criticality ?? ''),
          version: app.version ?? '',
          icon: app.icon ?? '',
          web_url: app.web_url ?? '',
          description: app.description ?? '',
          services: app.services.map((s) => ({ id: s.id, display: s.display })),
          cluster: app.cluster ? [{ id: app.cluster.id, display: app.cluster.display }] : [],
        };
        setForm(loaded);
        setInitial(JSON.stringify(loaded));
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [api, desc]);

  if (!form) return error ? <div className="alert alert-danger py-1 small">{error}</div> : <div className="text-muted small">{t('Loading…')}</div>;

  const urlValid = !form.web_url || /^https?:\/\/\S+$/i.test(form.web_url.trim());
  const dirty = JSON.stringify(form) !== initial;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updateApplication(desc.id, {
        name: form.name.trim(),
        status: form.status,
        criticality: form.criticality,
        version: form.version.trim(),
        icon: form.icon,
        web_url: form.web_url.trim(),
        description: form.description.trim(),
        services: form.services.map((s) => s.id),
        cluster: form.cluster[0]?.id ?? null,
      });
      setInitial(JSON.stringify(form));
      notify(t('Application saved.'), 'success');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset disabled={busy}>
      <div className="mb-2">
        <label className="form-label small" htmlFor="nsc-node-app-name">Name</label>
        <input id="nsc-node-app-name" className="form-control form-control-sm" value={form.name} maxLength={100}
          onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </div>
      <div className="row g-2 mb-2">
        <div className="col-7">
          <label className="form-label small" htmlFor="nsc-node-app-status">Status</label>
          <select id="nsc-node-app-status" className="form-select form-select-sm" value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value })}>
            {APPLICATION_STATUSES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
          </select>
        </div>
        <div className="col-5">
          <label className="form-label small" htmlFor="nsc-node-app-version">Version</label>
          <input id="nsc-node-app-version" className="form-control form-control-sm" value={form.version} maxLength={50}
            onChange={(e) => setForm({ ...form, version: e.target.value })} />
        </div>
      </div>
      <div className="mb-2">
        <label className="form-label small" htmlFor="nsc-node-app-criticality">{t('Criticality')}</label>
        <select id="nsc-node-app-criticality" className="form-select form-select-sm" value={form.criticality}
          title={t('How much an outage hurts; weights the SPOF ranking')}
          onChange={(e) => setForm({ ...form, criticality: e.target.value })}>
          <option value="">{t('Not set')}</option>
          {APPLICATION_CRITICALITIES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
        </select>
      </div>
      <div className="mb-2">
        <span className="form-label small d-block">{t('Icon')}</span>
        <IconPicker value={form.icon} idPrefix="nsc-node-app-icon" onChange={(icon) => setForm({ ...form, icon })} />
      </div>
      <div className="mb-2">
        <label className="form-label small" htmlFor="nsc-node-app-url">URL</label>
        <input id="nsc-node-app-url" className={`form-control form-control-sm${urlValid ? '' : ' is-invalid'}`}
          value={form.web_url} maxLength={200} placeholder="https://…"
          onChange={(e) => setForm({ ...form, web_url: e.target.value })} />
      </div>
      <div className="mb-2">
        <label className="form-label small" htmlFor="nsc-node-app-description">{t('Description')}</label>
        <input id="nsc-node-app-description" className="form-control form-control-sm" value={form.description} maxLength={200}
          onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </div>
      <div className="mb-2">
        <span className="form-label small d-block">Services</span>
        <MultiObjectPicker label="ipam.service" value={form.services} idPrefix="nsc-node-app-services"
          onChange={(services) => setForm({ ...form, services })} />
      </div>
      <details className="mb-2" open={form.cluster.length > 0}>
        <summary className="form-label small">{t('Runs in a cluster')}</summary>
        <div className="form-text mb-2">{t('For applications without a fixed host, e.g. a Kubernetes workload: they fail once all nodes of the cluster are down.')}</div>
        <MultiObjectPicker label="virtualization.cluster" value={form.cluster} idPrefix="nsc-node-app-cluster" single
          onChange={(cluster) => setForm({ ...form, cluster })} />
      </details>
      {error && <div className="alert alert-danger py-1 small">{error}</div>}
      <button type="button" className="btn btn-sm btn-primary" disabled={!dirty || !urlValid || !form.name.trim()} onClick={save}>
        <i className="mdi mdi-content-save-outline" /> {t('Save')}
      </button>
    </fieldset>
  );
}

export function NodePanel({
  desc, flows, portals = [], cables, members, describe, layoutEditable, networkColor = '', onNetworkColor, impactActive, scenarioSize = 0, onAddToImpact, onProxyWizard, onClose, onChanged, onRemove, onSelectFlow,
  onSelectObject, onToggleImpact, onNewService, onReplace,
}: Props) {
  const { perms, readOnly, netboxBase } = useEditor();
  const [tab, setTab] = useState<'info' | 'edit'>('info');

  const canEditObject = !readOnly && (
    (desc.type === 'service' && perms.change_service)
    || (desc.type === 'application' && perms.change_application)
  );
  const isHost = desc.type === 'device' || desc.type === 'virtualmachine';

  const connections = useMemo(() => flows
    .filter((f) => f.source === desc.key || f.target === desc.key)
    .map((f) => {
      const outgoing = f.source === desc.key;
      const other = describe(outgoing ? f.target : f.source);
      return { flow: f, outgoing, otherName: other?.name ?? (outgoing ? f.target : f.source) };
    })
    // Lines to a linked canvas: on the link box they name both ends, on the object the far object and its canvas
    .concat(portals
      .filter((p) => p.source === desc.key || p.target === desc.key)
      .map((p) => {
        const outgoing = p.source === desc.key;
        const near = describe(outgoing ? p.target : p.source)?.name ?? (outgoing ? p.target : p.source);
        return {
          flow: p.flow, outgoing, otherName: desc.type === 'canvas' ? `${near} ↔ ${p.far_name}` : `${p.far_name} (${near})`,
        };
      })), [flows, portals, desc.key, desc.type, describe]);

  // Cables of this device, own interface first
  const links = useMemo(() => cables
    .filter((c) => c.source === desc.key || c.target === desc.key)
    .map((c) => {
      const mine = c.source === desc.key;
      const otherKey = mine ? c.target : c.source;
      return {
        cable: c,
        otherKey,
        otherName: describe(otherKey)?.name ?? otherKey,
        pairs: c.interfaces.map(([a, b]) => (mine ? [a, b] : [b, a])),
      };
    })
    .sort((a, b) => a.otherName.localeCompare(b.otherName)), [cables, desc.key, describe]);

  return (
    <aside className="nsc-panel" aria-label={t('Details of {name}', { name: desc.name })}>
      <div className="nsc-panel-head nsc-node-panel-head" style={{ ['--nsc-status' as string]: statusColorVar(desc.status?.color) }}>
        <span className="nsc-panel-icon"><i className={`mdi ${nodeIcon(desc)}`} /></span>
        <div className="flex-grow-1 min-w-0">
          <div className="small text-muted text-uppercase" title={typeHint(desc)}>{nodeTypeLabel(desc)}</div>
          <h6 className="mb-0 text-truncate" title={desc.name}>{desc.name}</h6>
        </div>
        <button type="button" className="btn-close" aria-label={t('Close')} onClick={onClose} />
      </div>

      {canEditObject && (
        <div className="nsc-panel-tabs">
          <button type="button" className={tab === 'info' ? 'active' : ''} onClick={() => setTab('info')}>{t('Overview')}</button>
          <button type="button" className={tab === 'edit' ? 'active' : ''} onClick={() => setTab('edit')}>
            <i className="mdi mdi-pencil" /> {t('Edit')}
          </button>
        </div>
      )}

      <div className="nsc-panel-body">
        {tab === 'edit' && canEditObject ? (
          desc.type === 'service'
            ? <ServiceEditor desc={desc} onChanged={onChanged} />
            : <ApplicationEditor desc={desc} onChanged={onChanged} />
        ) : (
          <>
            <div className="nsc-type-hint">{typeHint(desc)}</div>
            <dl className="nsc-facts">
              {desc.status && (
                <>
                  <dt>Status</dt>
                  <dd><span className="nsc-status-dot" style={{ background: statusColorVar(desc.status.color) }} /> {desc.status.label}</dd>
                </>
              )}
              {desc.service && (
                <>
                  <dt>Ports</dt>
                  <dd>{desc.service.ports_label || `${desc.service.protocol_label} ${desc.service.ports.join(', ')}`}</dd>
                  <dt>{t('Runs on')}</dt>
                  <dd>{desc.service.parent_name || '–'}</dd>
                </>
              )}
              {desc.application && (
                <>
                  {desc.application.version && (<><dt>Version</dt><dd>{desc.application.version}</dd></>)}
                  {desc.application.criticality && (
                    <><dt>{t('Criticality')}</dt><dd><span className={`nsc-crit nsc-crit-${desc.application.criticality}`}>{t(APPLICATION_CRITICALITIES.find(([v]) => v === desc.application?.criticality)?.[1] ?? desc.application.criticality)}</span></dd></>
                  )}
                  {desc.application.web_url && (
                    <>
                      <dt>URL</dt>
                      <dd className="text-truncate">
                        <a href={desc.application.web_url} target="_blank" rel="noreferrer">{desc.application.web_url}</a>
                      </dd>
                    </>
                  )}
                  <dt>Services</dt>
                  <dd>{desc.application.service_keys.length}</dd>
                  {desc.application.cluster && (<><dt>Cluster</dt><dd>{desc.application.cluster.name}</dd></>)}
                </>
              )}
              {desc.cluster_k8s && desc.control_plane && (<><dt>{t('Role')}</dt><dd>{t('Kubernetes control plane')}</dd></>)}
              {members?.kubernetes && !!members.control_plane?.length && (
                <>
                  <dt>{t('Control plane')}</dt>
                  <dd>{t('{count} node(s), can lose {spare}', {
                    count: members.control_plane.length, spare: controlPlaneTolerance(members.control_plane.length),
                  })}</dd>
                </>
              )}
              {desc.ip?.role_label && (<><dt>{t('Role')}</dt><dd>{desc.ip.role_label}</dd></>)}
              {desc.ip?.dns_name && (<><dt>DNS</dt><dd className="text-truncate">{desc.ip.dns_name}</dd></>)}
              {desc.ip?.interface && (<><dt>Interface</dt><dd className="text-truncate">{desc.ip.interface}</dd></>)}
              {desc.ip?.vrf && (<><dt>VRF</dt><dd>{desc.ip.vrf}</dd></>)}
              {desc.network?.vid != null && (<><dt>VID</dt><dd>{desc.network.vid}</dd></>)}
              {desc.network?.vrf && (<><dt>VRF</dt><dd>{desc.network.vrf}</dd></>)}
              {desc.network?.overlay && (
                <><dt>{t('Overlay')}</dt><dd title={t('Runs over the other networks of its members: no redundant path in the impact analysis')}>{t('VPN, runs over the other networks')}</dd></>
              )}
              {desc.primary_ip && (<><dt>IP</dt><dd className="font-monospace">{desc.primary_ip}</dd></>)}
              {desc.subtitle && !desc.service && !desc.application && (<><dt>Info</dt><dd>{desc.subtitle}</dd></>)}
            </dl>

            {desc.network && onNetworkColor && (
              <>
                <h6 className="small text-uppercase text-muted">{t('Network colour on this canvas')}</h6>
                <div className="nsc-color-row mb-2" role="group" aria-label={t('Network colour on this canvas')}>
                  <button
                    type="button"
                    className={`nsc-color-swatch nsc-color-auto${networkColor ? '' : ' active'}`}
                    title={t('Default colour')}
                    disabled={!layoutEditable}
                    onClick={() => onNetworkColor('')}
                  />
                  {LINE_COLORS.map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`nsc-color-swatch${networkColor === value ? ' active' : ''}`}
                      style={{ background: `#${value}` }}
                      title={t(label)}
                      disabled={!layoutEditable}
                      onClick={() => onNetworkColor(value)}
                    />
                  ))}
                </div>
              </>
            )}

            <div className="nsc-panel-actions">
              <a className="btn btn-sm btn-outline-primary" href={desc.url} target="_blank" rel="noreferrer">
                <i className="mdi mdi-open-in-new" /> {t('Open in NetBox')}
              </a>
              {!readOnly && (
                <a className="btn btn-sm btn-outline-secondary" href={editUrl(desc)} title={t('Opens the NetBox form and returns here afterwards')}>
                  <i className="mdi mdi-pencil-outline" /> {t('Edit all fields')}
                </a>
              )}
              {canEditObject && (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setTab('edit')}>
                  <i className="mdi mdi-pencil" /> {t('Quick edit')}
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm ${impactActive ? 'btn-danger' : 'btn-outline-danger'}`}
                onClick={onToggleImpact}
                title={t('Shows what is affected if this object fails')}
              >
                <i className="mdi mdi-lightning-bolt-outline" /> {impactActive ? t('Hide impact') : t('Impact analysis')}
              </button>
              {onProxyWizard && (
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={onProxyWizard}
                  title={t('Put several applications behind this proxy at once')}>
                  <i className="mdi mdi-router-network" /> {t('Proxy assistant…')}
                </button>
              )}
              {!impactActive && scenarioSize > 0 && onAddToImpact && (
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={onAddToImpact}
                  title={t('Let this object fail as well (several failures at once)')}>
                  <i className="mdi mdi-lightning-bolt" /> {t('Add to failure')}
                </button>
              )}
              {layoutEditable && (
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onReplace} title={t('Swap the NetBox object behind this node, e.g. after an upgrade')}>
                  <i className="mdi mdi-swap-horizontal" /> {t('Replace…')}
                </button>
              )}
              {layoutEditable && (
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={onRemove} title={t('The object stays in NetBox')}>
                  <i className="mdi mdi-close-circle-outline" /> {t('Remove from this canvas')}
                </button>
              )}
              {isHost && !readOnly && perms.add_service && (
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onNewService}>
                  <i className="mdi mdi-plus" /> {t('Service on this host')}
                </button>
              )}
            </div>

            {members?.kubernetes && (
              <>
                <MemberList title={t('Control plane')} keys={members.control_plane ?? []} describe={describe} onSelect={onSelectObject} />
                <MemberList
                  title={t('Worker nodes')}
                  keys={members.hosts.filter((k) => !members.control_plane?.includes(k))}
                  describe={describe}
                  onSelect={onSelectObject}
                />
                <MemberList title={t('Workloads')} keys={members.vms} describe={describe} onSelect={onSelectObject} />
              </>
            )}

            {desc.type === 'device' && links.length > 0 && (
              <>
                <h6 className="nsc-panel-subtitle">{t('Cables on this canvas')}</h6>
                <div className="list-group list-group-flush mb-2">
                  {links.map(({ cable, otherKey, otherName, pairs }) => (
                    <div key={cable.id} className="list-group-item nsc-conn-item">
                      <i className="mdi mdi-ethernet-cable" />
                      <button
                        type="button"
                        className="btn btn-link p-0 text-start flex-grow-1 min-w-0 text-reset text-decoration-none"
                        onClick={() => onSelectObject(otherKey)}
                        title={t('Show {name} on the canvas', { name: otherName })}
                      >
                        <span className="d-block text-truncate">{otherName}</span>
                        {pairs.map(([own, other]) => (
                          <span key={`${own}-${other}`} className="d-block small text-muted">{own} → {other}</span>
                        ))}
                        {(!cable.active || cable.patched) && (
                          <span className="d-block small text-muted">
                            {[!cable.active && t('not connected yet'), cable.patched && t('via patch panel')]
                              .filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </button>
                      {cable.cable_ids.length > 0 && (
                        <a
                          href={`${netboxBase}dcim/cables/${cable.cable_ids[0]}/`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-muted"
                          title={t('Open cable in NetBox')}
                        >
                          <i className="mdi mdi-open-in-new" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            <h6 className="nsc-panel-subtitle">{t('Connections on this canvas')}</h6>
            {connections.length === 0 ? (
              <div className="text-muted small mb-2">{t('None.')}</div>
            ) : (
              <div className="list-group list-group-flush mb-2">
                {connections.map(({ flow, outgoing, otherName }) => (
                  <button key={flow.id} type="button" className="list-group-item list-group-item-action nsc-conn-item" onClick={() => onSelectFlow(flow.id)}>
                    <i className={`mdi ${flow.direction === 'bi' ? 'mdi-arrow-left-right' : outgoing ? 'mdi-arrow-right' : 'mdi-arrow-left'}`} />
                    <span className="flex-grow-1 min-w-0">
                      <span className="d-block text-truncate">{otherName}</span>
                      <span className="small text-muted">{flowLabel(flow)}</span>
                    </span>
                    <i className="mdi mdi-chevron-right text-muted" />
                  </button>
                ))}
              </div>
            )}
            {!readOnly && (perms.add_connection || perms.change_service) && !NO_CONNECTION_TYPES.has(desc.type) && (
              <div className="nsc-hint">
                <i className="mdi mdi-gesture-tap-hold" /> {t('New connection: drag from the dot on the right of the node and drop it on another node.')}
              </div>
            )}

            {layoutEditable && (
              <div className="nsc-hint mt-2">
                <i className="mdi mdi-information-outline" />{' '}
                {t('"Remove" (or the Del key) only takes the node off this canvas. To delete it in NetBox, use "Edit all fields" → Delete.')}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
