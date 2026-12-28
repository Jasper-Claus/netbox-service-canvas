import { Handle, NodeResizer, NodeToolbar, Position, useStore, type NodeProps } from '@xyflow/react';
import { memo } from 'react';
import type { ObjectNode as ObjectNodeType } from '../graph';
import { useEditor } from '../context';
import { NO_CONNECTION_TYPES, type ObjectDescriptor } from '../types';
import { t } from '../i18n';
import { baseSide, SIDES } from '../ends';

export const NODE_ICONS: Record<string, string> = {
  device: 'mdi-server',
  virtualmachine: 'mdi-monitor',
  service: 'mdi-cog-outline',
  application: 'mdi-apps',
  prefix: 'mdi-ip-network-outline',
  vlan: 'mdi-lan',
  ipaddress: 'mdi-ip-outline',
  circuit: 'mdi-transit-connection-variant',
  cluster: 'mdi-server-network',
  k8snode: 'mdi-server',
  workload: 'mdi-cube-outline',
  canvas: 'mdi-open-in-app',
  dnsrecord: 'mdi-dns',
  endpoint: 'mdi-cellphone-link',
};

/** Icon of a node: the application's own icon, a load balancer for VIPs, otherwise the icon of its type. */
export function nodeIcon(desc: ObjectDescriptor): string {
  if (desc.application?.icon) return desc.application.icon;
  if (desc.icon) return desc.icon;
  if (desc.ip?.role === 'vip') return 'mdi-scale-balance';
  return NODE_ICONS[desc.type] || 'mdi-shape-outline';
}

/** Short type label of a node ("VIP" for IP addresses with the VIP role). */
export function nodeTypeLabel(desc: ObjectDescriptor): string {
  if (desc.ip?.role === 'vip') return 'VIP';
  if (desc.type_label) return desc.type_label;
  return NODE_TYPE_LABELS[desc.type] ?? desc.type;
}

export const NODE_TYPE_LABELS: Record<string, string> = {
  device: 'Device',
  virtualmachine: 'VM',
  service: 'Service',
  application: 'App',
  prefix: 'Prefix',
  vlan: 'VLAN',
  ipaddress: 'IP',
  circuit: 'Circuit',
  cluster: 'Cluster',
  k8snode: 'Node',
  workload: 'Workload',
  canvas: 'Canvas',
  dnsrecord: 'DNS',
  endpoint: 'Endpoint',
};

/** NetBox color names (ColorChoices) used by status choices, mapped to Tabler CSS variables. */
export function statusColorVar(color: string | null | undefined): string {
  if (!color) return 'var(--tblr-secondary, #9aa0ac)';
  if (/^[0-9a-f]{6}$/i.test(color)) return `#${color}`;
  return `var(--tblr-${color}, ${color})`;
}

function ObjectNodeComponent({ id, data, selected }: NodeProps<ObjectNodeType>) {
  const { readOnly, perms, removeNode, resetNodeSize } = useEditor();
  const desc = data.desc;
  const removable = !readOnly && perms.edit_layout;
  // Only a size set by resizing counts (the node's own width/height); NodeProps also carries the measured size,
  // which every node has, and treating that as "resized" let cards grow with their text.
  const sized = useStore((s) => {
    const node = s.nodeLookup.get(id);
    return !!(node?.width && node?.height);
  });
  const resizer = (
    <NodeResizer
      isVisible={removable && selected}
      minWidth={160}
      minHeight={56}
      shouldResize={() => removable}
    />
  );
  const toolbar = removable && (
    <NodeToolbar isVisible={selected} position={Position.Top} align="end" className="nsc-group-toolbar nsc-node-toolbar">
      {sized && (
        <button type="button" className="btn btn-sm btn-ghost-secondary" title={t('Back to the default size')} onClick={() => resetNodeSize(data.key)}>
          <i className="mdi mdi-arrow-collapse" /> {t('Reset size')}
        </button>
      )}
      <button type="button" className="btn btn-sm btn-ghost-danger" title={t('Remove from this canvas (Del). The object stays in NetBox.')} onClick={() => removeNode(data.key)}>
        <i className="mdi mdi-close-circle-outline" /> {t('Remove')}
      </button>
    </NodeToolbar>
  );
  // Networks only get derived "member of" edges, no connections
  const connectable = !readOnly && (perms.add_connection || perms.change_service)
    && !(desc && NO_CONNECTION_TYPES.has(desc.type));
  const impactClass = data.impact ? ` nsc-impact-${data.impact}` : '';

  if (!desc) {
    return (
      <div className={`nsc-node nsc-node-missing${selected ? ' selected' : ''}${impactClass}`} title={data.key}>
        {toolbar}
        <Handle type="target" position={Position.Left} isConnectable={false} />
        <div className="nsc-node-head">
          <i className="mdi mdi-help-circle-outline" />
          <span className="nsc-node-name">{t('Not available')}</span>
        </div>
        <div className="nsc-node-sub">{data.key}: {t('deleted or no permission')}</div>
        <Handle type="source" position={Position.Right} isConnectable={false} />
      </div>
    );
  }

  const ports = desc.service?.ports?.length
    ? desc.service.ports_label || `${desc.service.protocol_label} ${desc.service.ports.join(', ')}`
    : null;
  const app = desc.application;
  const overlay = !!desc.network?.overlay;
  const style: Record<string, string> = { '--nsc-status': statusColorVar(desc.status?.color) };
  // Networks: their colour on this canvas, shared with their "member of" lines
  if (data.color && desc.network) style['--nsc-net'] = `#${data.color}`;

  return (
    <div
      className={`nsc-node nsc-node-${desc.type}${selected ? ' selected' : ''}${data.focused ? ' focused' : ''}${impactClass}${sized ? ' nsc-node-sized' : ''}${overlay ? ' nsc-node-overlay' : ''}${data.diff ? ` nsc-diff-node-${data.diff}` : ''}`}
      style={style}
      title={desc.status ? t('Status: {status}. Click for details', { status: desc.status.label }) : t('Click for details')}
    >
      {toolbar}
      {resizer}
      <div className="nsc-node-head">
        <i className={`mdi ${nodeIcon(desc)}`} />
        <span className="nsc-node-name" title={desc.name}>{desc.name}</span>
        <span className="nsc-node-type">{nodeTypeLabel(desc)}</span>
        {overlay && <span className="nsc-node-badge" title={t('Overlay network: runs over the other networks of its members')}>VPN</span>}
        {desc.cluster_k8s && desc.control_plane && <span className="nsc-node-badge nsc-badge-control" title={t('Kubernetes control plane')}>CP</span>}
      </div>
      <div className="nsc-node-sub">
        {ports && <span className="nsc-node-ports">{ports}</span>}
        {app?.version && <span>v{app.version}</span>}
        {app?.cluster && (
          <span className="text-truncate">
            <i className={`mdi ${desc.cluster_k8s ? 'mdi-kubernetes' : 'mdi-server-network'}`} /> {app.cluster.name}
          </span>
        )}
        {app?.web_url && (
          <a className="nodrag text-truncate" href={app.web_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            <i className="mdi mdi-open-in-new" /> {app.web_url.replace(/^https?:\/\//i, '')}
          </a>
        )}
        {desc.primary_ip && <span className="font-monospace">{desc.primary_ip}</span>}
        {desc.subtitle && !app && <span className="text-truncate">{desc.subtitle}</span>}
      </div>
      {data.diff && (
        <span className={`nsc-diff-badge nsc-diff-${data.diff}`}>
          <i className={`mdi ${data.diff === 'added' ? 'mdi-plus-circle' : 'mdi-circle-edit-outline'}`} /> {data.diff === 'added' ? t('new') : t('changed')}
        </span>
      )}
      {data.impact === 'root' && <span className="nsc-impact-badge"><i className="mdi mdi-lightning-bolt" /> {t('Failure')}</span>}
      {/* One dot per attachment point; its id is stored as the end of the drawn line */}
      {SIDES.map((side) => (
        <Handle
          key={side}
          id={side}
          type="source"
          position={baseSide(side) as Position}
          className={`nsc-dot-${side}`}
          isConnectable={connectable}
        />
      ))}
    </div>
  );
}

export const ObjectNode = memo(ObjectNodeComponent);
