import { useState } from 'react';
import { ApiError } from '../api';
import { useEditor } from '../context';
import { isCustomObjectKey, LABEL_TO_TYPE, makeKey, parseKey } from '../graph';
import { t } from '../i18n';
import type { ObjectDescriptor } from '../types';
import { Modal, Section } from './Modal';
import { ObjectPicker, type Picked, type PickerType } from './ObjectPicker';

/** Object types a node can be replaced with (the node's own type is offered first). */
const TYPES: PickerType[] = [
  { label: 'dcim.device', title: 'Device', icon: 'mdi-server' },
  { label: 'virtualization.virtualmachine', title: 'Virtual machine', icon: 'mdi-monitor' },
  { label: 'ipam.service', title: 'Service', icon: 'mdi-cog-outline' },
  { label: 'netbox_service_canvas.application', title: 'Application', icon: 'mdi-apps' },
  { label: 'ipam.prefix', title: 'Prefix', icon: 'mdi-ip-network-outline' },
  { label: 'ipam.vlan', title: 'VLAN', icon: 'mdi-lan' },
  { label: 'ipam.ipaddress', title: 'IP address', icon: 'mdi-ip-outline' },
  { label: 'circuits.circuit', title: 'Circuit', icon: 'mdi-transit-connection-variant' },
  { label: 'virtualization.cluster', title: 'Cluster', icon: 'mdi-server-network' },
];

export interface ReplaceResult {
  canvases: number;
  connections: number;
  hops: number;
  skipped_connections: number;
  new_key: string;
}

interface Props {
  desc: ObjectDescriptor;
  onClose: () => void;
  onReplaced: (result: ReplaceResult) => void;
}

/** Swap the object behind a node (e.g. after a server upgrade) and keep its place on the canvas. */
export function ReplaceModal({ desc, onClose, onReplaced }: Props) {
  const { api } = useEditor();
  const ownLabel = parseKey(desc.key)?.label ?? 'dcim.device';
  const custom = api.extraTypes.filter((e) => isCustomObjectKey(e.label)).map(({ label, title, icon }) => ({ label, title, icon }));
  const types = [...TYPES, ...custom].sort((a, b) => Number(b.label === ownLabel) - Number(a.label === ownLabel));
  const [picked, setPicked] = useState<Picked>({ label: ownLabel, id: null });
  const [everywhere, setEverywhere] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const newKey = picked.id ? makeKey(picked.label, picked.id) : null;
  const valid = !!newKey && newKey !== desc.key && (!!LABEL_TO_TYPE[picked.label] || isCustomObjectKey(newKey));

  const submit = async () => {
    if (!valid || !newKey) return;
    setBusy(true);
    setError(null);
    try {
      onReplaced(await api.replaceObject(desc.key, newKey, everywhere));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('Replace {name}', { name: desc.name })}
      icon="mdi-swap-horizontal"
      subtitle={t('For example after an upgrade or rebuild: the node keeps its position, group and size, only the NetBox object behind it changes.')}
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={!valid || busy} onClick={submit}>
            <i className="mdi mdi-swap-horizontal" /> {busy ? t('Saving…') : t('Replace')}
          </button>
        </>
      )}
    >
      <Section title={t('Replace with')}>
        <ObjectPicker types={types} value={picked} onChange={setPicked} idPrefix="nsc-replace" />
      </Section>
      <div className="form-check mt-3">
        <input
          id="nsc-replace-everywhere"
          type="checkbox"
          className="form-check-input"
          checked={everywhere}
          onChange={(e) => setEverywhere(e.target.checked)}
        />
        <label className="form-check-label" htmlFor="nsc-replace-everywhere">
          {t('Everywhere: replace it on all canvases and move its connections and hops to the new object')}
        </label>
        <div className="form-text">
          {everywhere
            ? t('Connections are NetBox data shared by all canvases; they keep their routing. Services of the old host are not moved.')
            : t('Only this canvas changes. Lines to the old object will no longer show here.')}
        </div>
      </div>
      {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}
    </Modal>
  );
}
