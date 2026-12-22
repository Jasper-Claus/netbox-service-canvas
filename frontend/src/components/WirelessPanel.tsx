import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import { CABLE_STATUSES, choiceValue, SSID_MAX, type WirelessRecord } from '../cables';
import { useEditor } from '../context';
import { t } from '../i18n';
import type { Cable, ObjectDescriptor } from '../types';
import { safeHref } from '../util';

interface Props {
  link: Cable;
  describe: (key: string) => ObjectDescriptor | null;
  onClose: () => void;
  /** Called after a wireless link was changed in NetBox (the canvas reloads the graph). */
  onChanged: () => void;
}

/** The NetBox wireless links between two devices: interfaces, SSID and status, written straight to NetBox. */
export function WirelessPanel({ link, describe, onClose, onChanged }: Props) {
  const { api, perms, readOnly, notify } = useEditor();
  const canChange = !readOnly && !!perms.change_wirelesslink;
  const [records, setRecords] = useState<WirelessRecord[] | null>(null);
  const [forms, setForms] = useState<Record<number, { ssid: string; status: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ids = link.wireless_ids;
  useEffect(() => {
    let alive = true;
    api.wirelessLinks(ids ?? [])
      .then((list) => {
        if (!alive) return;
        setRecords(list);
        setForms(Object.fromEntries(list.map((w) => [w.id, { ssid: w.ssid ?? '', status: choiceValue(w.status) || 'connected' }])));
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [api, ids]);

  const name = (key: string) => describe(key)?.name ?? key;

  const save = async (id: number) => {
    setBusy(true);
    setError(null);
    try {
      await api.updateWirelessLink(id, { ssid: forms[id].ssid.trim(), status: forms[id].status });
      notify(t('WLAN connection saved.'), 'success');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const setField = (id: number, patch: Partial<{ ssid: string; status: string }>) => {
    setForms((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  };

  return (
    <aside className="nsc-panel">
      <div className="nsc-panel-head">
        <h6 className="mb-0"><i className="mdi mdi-wifi" /> {name(link.source)} ↔ {name(link.target)}</h6>
        <button type="button" className="btn-close" aria-label={t('Close')} onClick={onClose} />
      </div>
      <div className="nsc-panel-body">
        {!records && !error && <p className="small text-muted">{t('Loading…')}</p>}
        {records?.map((w) => {
          const pair = link.interfaces[(ids ?? []).indexOf(w.id)];
          return (
            <fieldset key={w.id} className="mb-3" disabled={!canChange || busy}>
              <div className="d-flex align-items-center justify-content-between mb-1">
                <span className="small fw-bold">{pair ? `${pair[0]} ↔ ${pair[1]}` : `#${w.id}`}</span>
                <a className="small" href={safeHref(w.display_url)} target="_blank" rel="noreferrer">
                  {t('Open in NetBox')} <i className="mdi mdi-open-in-new" />
                </a>
              </div>
              <div className="row g-1 mb-1">
                <div className="col-6">
                  <input className="form-control form-control-sm" placeholder="SSID" aria-label="SSID" maxLength={SSID_MAX}
                    value={forms[w.id].ssid} onChange={(e) => setField(w.id, { ssid: e.target.value })} />
                </div>
                <div className="col-6">
                  <select className="form-select form-select-sm" value={forms[w.id].status} aria-label={t('Status')}
                    onChange={(e) => setField(w.id, { status: e.target.value })}>
                    {CABLE_STATUSES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
                  </select>
                </div>
              </div>
              <button type="button" className="btn btn-sm btn-primary w-100" onClick={() => void save(w.id)}>
                {busy ? t('Saving…') : t('Save')}
              </button>
            </fieldset>
          );
        })}
        {!canChange && records && (
          <p className="small text-muted">{t('Changing WLAN connections needs the permission to change wireless links in NetBox.')}</p>
        )}
        {error && <div className="alert alert-danger mt-2 mb-0 small">{error}</div>}
      </div>
    </aside>
  );
}
