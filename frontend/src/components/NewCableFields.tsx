import { useEffect, useState } from 'react';
import { CABLE_STATUSES, CABLE_TYPES, LENGTH_UNITS, portOptions, type NewCable, type PortOption } from '../cables';
import { LINE_COLORS } from '../choices';
import { useEditor } from '../context';
import { parseKey } from '../graph';
import { t } from '../i18n';
import type { ObjectDescriptor } from '../types';

/** Free interfaces of a device for a new cable (interfaces that already have a cable are shown but disabled). */
function InterfaceSelect({ device, value, onChange, id }: {
  device: ObjectDescriptor; value: number | null; onChange: (id: number | null) => void; id: string;
}) {
  const { api } = useEditor();
  const [options, setOptions] = useState<PortOption[] | null>(null);
  useEffect(() => {
    const key = parseKey(device.key);
    if (!key) return;
    let alive = true;
    api.ports('dcim.interface', key.id)
      .then((ports) => alive && setOptions(portOptions(ports, null)))
      .catch(() => alive && setOptions([]));
    return () => {
      alive = false;
    };
  }, [api, device.key]);
  return (
    <>
      <label className="form-label" htmlFor={id}>{t('Interface on {device}', { device: device.name })}</label>
      <select id={id} className="form-select" value={value ?? ''} disabled={!options}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{options ? t('Choose…') : t('Loading…')}</option>
        {(options ?? []).map((o) => (
          <option key={o.id} value={o.id} disabled={o.taken}>{o.name}{o.taken ? ` (${t('in use')})` : ''}</option>
        ))}
      </select>
      {options && !options.length && <div className="form-text">{t('This device has no interfaces in NetBox.')}</div>}
    </>
  );
}

/** Fields of a new NetBox cable between two devices: an interface at each end, type, status, colour, label, length. */
export function NewCableFields({ source, target, value, onChange }: {
  source: ObjectDescriptor; target: ObjectDescriptor; value: NewCable; onChange: (v: NewCable) => void;
}) {
  const set = (patch: Partial<NewCable>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className="row mb-3">
        <div className="col-6">
          <InterfaceSelect id="nsc-cable-a" device={source} value={value.a?.id ?? null}
            onChange={(id) => set({ a: id ? { type: 'dcim.interface', id } : null })} />
        </div>
        <div className="col-6">
          <InterfaceSelect id="nsc-cable-b" device={target} value={value.b?.id ?? null}
            onChange={(id) => set({ b: id ? { type: 'dcim.interface', id } : null })} />
        </div>
      </div>
      <div className="row mb-3">
        <div className="col-6">
          <label className="form-label" htmlFor="nsc-cable-type">{t('Type')}</label>
          <select id="nsc-cable-type" className="form-select" value={value.type ?? ''} onChange={(e) => set({ type: e.target.value })}>
            {CABLE_TYPES.map(([v, l]) => <option key={v} value={v}>{v ? l : t('Type: not set')}</option>)}
          </select>
        </div>
        <div className="col-6">
          <label className="form-label" htmlFor="nsc-cable-status">Status</label>
          <select id="nsc-cable-status" className="form-select" value={value.status ?? 'connected'} onChange={(e) => set({ status: e.target.value })}>
            {CABLE_STATUSES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
          </select>
        </div>
      </div>
      <div className="row mb-3">
        <div className="col-6">
          <label className="form-label" htmlFor="nsc-cable-label">{t('Label')}</label>
          <input id="nsc-cable-label" className="form-control" maxLength={100} value={value.label ?? ''} onChange={(e) => set({ label: e.target.value })} />
        </div>
        <div className="col-6">
          <label className="form-label" htmlFor="nsc-cable-length">{t('Length')}</label>
          <div className="d-flex gap-1">
            <input id="nsc-cable-length" className="form-control" inputMode="decimal" value={value.length ?? ''} onChange={(e) => set({ length: e.target.value })} />
            <select className="form-select w-auto" aria-label={t('Unit')} value={value.length_unit ?? 'm'} onChange={(e) => set({ length_unit: e.target.value })}>
              {LENGTH_UNITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </div>
      </div>
      <div className="mb-2">
        <div className="form-label">{t('Cable colour')}</div>
        <div className="nsc-color-row" role="group" aria-label={t('Cable colour')}>
          {LINE_COLORS.map(([hex, label]) => (
            <button key={hex} type="button" className={`nsc-color-swatch${value.color === hex ? ' active' : ''}`}
              style={{ background: `#${hex}` }} title={t(label)} onClick={() => set({ color: hex })} />
          ))}
          <button type="button" className="btn btn-sm btn-link p-0 ms-1" onClick={() => set({ color: '' })}>{t('none')}</button>
        </div>
      </div>
      <div className="form-text">{t('The cable is created in NetBox. Patch panels in between: create the cables in NetBox, the canvas follows the path.')}</div>
    </>
  );
}
