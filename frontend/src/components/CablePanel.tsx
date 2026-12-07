import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api';
import {
  CABLE_STATUSES, CABLE_TYPES, choiceValue, LENGTH_UNITS, portOptions, swapPort,
  type CableRecord, type PortOption, type PortType,
} from '../cables';
import { LINE_COLORS } from '../choices';
import { useEditor } from '../context';
import { parseKey } from '../graph';
import { t } from '../i18n';
import type { Cable, CablePortEnd, ObjectDescriptor } from '../types';
import { safeHref } from '../util';

interface Props {
  cable: Cable;
  describe: (key: string) => ObjectDescriptor | null;
  onClose: () => void;
  /** Called after a cable was changed in NetBox (the canvas reloads the graph). */
  onChanged: () => void;
}

interface CableForm {
  label: string;
  type: string;
  status: string;
  color: string;
  length: string;
  length_unit: string;
}

function formOf(c: CableRecord): CableForm {
  return {
    label: c.label ?? '',
    type: choiceValue(c.type),
    status: choiceValue(c.status) || 'connected',
    color: c.color ?? '',
    length: c.length === null || c.length === undefined ? '' : String(c.length),
    length_unit: choiceValue(c.length_unit) || 'm',
  };
}

/** Port select of one end: every port of the device of that type, ports with another cable disabled. */
function PortSelect({ end, onSwap, disabled }: {
  end: CablePortEnd; onSwap: (end: CablePortEnd, to: PortOption) => void; disabled: boolean;
}) {
  const { api } = useEditor();
  const [options, setOptions] = useState<PortOption[] | null>(null);
  useEffect(() => {
    const device = parseKey(end.device);
    if (!device) return;
    let alive = true;
    api.ports(end.type as PortType, device.id)
      .then((ports) => alive && setOptions(portOptions(ports, end.cable)))
      .catch(() => alive && setOptions(null));
    return () => {
      alive = false;
    };
  }, [api, end]);
  const list = options?.some((o) => o.id === end.id) ? options : [{ id: end.id, name: end.name, taken: false }, ...(options ?? [])];
  return (
    <select
      className="form-select form-select-sm"
      value={end.id}
      disabled={disabled}
      aria-label={t('Port')}
      onChange={(e) => {
        const to = list.find((o) => o.id === Number(e.target.value));
        if (to) onSwap(end, to);
      }}
    >
      {list.map((o) => (
        <option key={o.id} value={o.id} disabled={o.taken}>{o.name}{o.taken ? ` (${t('in use')})` : ''}</option>
      ))}
    </select>
  );
}

/**
 * A link between two devices: every pair of ports with a select to plug the cable into another port of the same
 * device, and the fields of each cable (label, type, status, colour, length), written straight to NetBox.
 */
export function CablePanel({ cable, describe, onClose, onChanged }: Props) {
  const { api, perms, readOnly, notify, netboxBase } = useEditor();
  const canChange = !readOnly && !!perms.change_cable;
  const [records, setRecords] = useState<CableRecord[] | null>(null);
  const [forms, setForms] = useState<Record<number, CableForm>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cableIds = useMemo(() => cable.cable_ids, [cable.cable_ids]);
  useEffect(() => {
    let alive = true;
    api.cables(cableIds)
      .then((list) => {
        if (!alive) return;
        setRecords(list);
        setForms(Object.fromEntries(list.map((c) => [c.id, formOf(c)])));
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [api, cableIds]);

  const name = (key: string) => describe(key)?.name ?? key;
  const ports = cable.ports ?? [];

  const swap = async (end: CablePortEnd, to: PortOption) => {
    const record = records?.find((c) => c.id === end.cable);
    if (!record) {
      setError(t('The cable at this port could not be loaded.'));
      return;
    }
    const patch = swapPort(record, { type: end.type, id: end.id }, { type: end.type, id: to.id, taken: to.taken });
    if ('error' in patch) {
      setError(t(patch.error));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.updateCable(record.id, patch.data);
      notify(t('Cable moved from {old} to {new} on {device}.', { old: end.name, new: to.name, device: name(end.device) }), 'success');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const save = async (id: number) => {
    const f = forms[id];
    const color = f.color.replace(/^#/, '').toLowerCase();
    if (color && !/^[0-9a-f]{6}$/.test(color)) {
      setError(t('The colour must be a hex value like ff0000.'));
      return;
    }
    const length = f.length.trim().replace(',', '.');
    if (length && !(Number(length) > 0)) {
      setError(t('The length must be a positive number.'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.updateCable(id, {
        label: f.label.trim(),
        type: f.type,
        status: f.status,
        color,
        length: length ? Number(length) : null,
        length_unit: length ? f.length_unit : '',
      });
      notify(t('Cable #{id} saved.', { id }), 'success');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const setField = (id: number, field: keyof CableForm, value: string) => {
    setForms((all) => ({ ...all, [id]: { ...all[id], [field]: value } }));
  };

  return (
    <aside className="nsc-panel">
      <div className="nsc-panel-head">
        <h6 className="mb-0"><i className="mdi mdi-ethernet-cable" /> {name(cable.source)} ↔ {name(cable.target)}</h6>
        <button type="button" className="btn-close" aria-label={t('Close')} onClick={onClose} />
      </div>
      <div className="nsc-panel-body">
        {cable.patched && (
          <p className="small text-muted">
            <i className="mdi mdi-swap-horizontal" /> {t('Runs through a patch panel. Changing a port moves the cable plugged into that port; put the patch panel on the canvas to see and edit every cable of the path.')}
          </p>
        )}
        <div className="small fw-bold mb-1">{t('Ports')}</div>
        {!ports.length && <p className="small text-muted">{t('Update the plugin backend to edit ports here.')}</p>}
        {ports.map((pair) => (
          <div key={`${pair.a.type}:${pair.a.id}-${pair.b.type}:${pair.b.id}`} className="nsc-cable-pair mb-2">
            <div>
              <div className="small text-muted text-truncate">{name(pair.a.device)}</div>
              <PortSelect end={pair.a} onSwap={(end, to) => void swap(end, to)} disabled={!canChange || busy || !records} />
            </div>
            <i className="mdi mdi-arrow-left-right align-self-end mb-1" />
            <div>
              <div className="small text-muted text-truncate">{name(pair.b.device)}</div>
              <PortSelect end={pair.b} onSwap={(end, to) => void swap(end, to)} disabled={!canChange || busy || !records} />
            </div>
          </div>
        ))}

        {!records && !error && <p className="small text-muted">{t('Loading…')}</p>}
        {records?.map((c) => {
          const f = forms[c.id];
          if (!f) return null;
          const types = CABLE_TYPES.some(([v]) => v === f.type) ? CABLE_TYPES : [...CABLE_TYPES, [f.type, f.type] as [string, string]];
          return (
            <fieldset key={c.id} className="nsc-cable-fields mt-3" disabled={!canChange || busy}>
              <div className="d-flex align-items-center justify-content-between mb-1">
                <span className="small fw-bold">{t('Cable #{id}', { id: c.id })}</span>
                <a className="small" href={safeHref(`${netboxBase}dcim/cables/${c.id}/`)} target="_blank" rel="noreferrer">
                  {t('Open in NetBox')} <i className="mdi mdi-open-in-new" />
                </a>
              </div>
              <div className="row g-1 mb-1">
                <div className="col-6">
                  <input className="form-control form-control-sm" placeholder={t('Label')} value={f.label}
                    onChange={(e) => setField(c.id, 'label', e.target.value)} />
                </div>
                <div className="col-6">
                  <select className="form-select form-select-sm" value={f.status} aria-label={t('Status')}
                    onChange={(e) => setField(c.id, 'status', e.target.value)}>
                    {CABLE_STATUSES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
                  </select>
                </div>
                <div className="col-6">
                  <select className="form-select form-select-sm" value={f.type} aria-label={t('Type')}
                    onChange={(e) => setField(c.id, 'type', e.target.value)}>
                    {types.map(([v, l]) => <option key={v} value={v}>{v ? l : t('Type: not set')}</option>)}
                  </select>
                </div>
                <div className="col-6 d-flex gap-1">
                  <input className="form-control form-control-sm" placeholder={t('Length')} value={f.length}
                    inputMode="decimal" onChange={(e) => setField(c.id, 'length', e.target.value)} />
                  <select className="form-select form-select-sm w-auto" value={f.length_unit} aria-label={t('Unit')}
                    onChange={(e) => setField(c.id, 'length_unit', e.target.value)}>
                    {LENGTH_UNITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              </div>
              <div className="nsc-color-row mb-1" role="group" aria-label={t('Cable colour')}>
                {LINE_COLORS.map(([hex, label]) => (
                  <button key={hex} type="button" className={`nsc-color-swatch${f.color === hex ? ' active' : ''}`}
                    style={{ background: `#${hex}` }} title={t(label)} onClick={() => setField(c.id, 'color', hex)} />
                ))}
                <input type="color" className="nsc-color-input" aria-label={t('Other colour')}
                  value={/^[0-9a-f]{6}$/i.test(f.color) ? `#${f.color}` : '#000000'}
                  onChange={(e) => setField(c.id, 'color', e.target.value.slice(1))} />
                <button type="button" className="btn btn-sm btn-link p-0 ms-1" onClick={() => setField(c.id, 'color', '')}>
                  {t('none')}
                </button>
              </div>
              <button type="button" className="btn btn-sm btn-primary w-100" onClick={() => void save(c.id)}>
                {busy ? t('Saving…') : t('Save cable')}
              </button>
            </fieldset>
          );
        })}
        {!canChange && records && (
          <p className="small text-muted mt-2">{t('Changing cables needs the permission to change cables in NetBox.')}</p>
        )}
        {error && <div className="alert alert-danger mt-2 mb-0 small">{error}</div>}
        <p className="small text-muted mt-3 mb-0">
          <i className="mdi mdi-gesture-tap" /> {t('Bend points: select the cable on the canvas and drag the points, like a connection line.')}
        </p>
      </div>
    </aside>
  );
}
