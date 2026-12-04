import { useState } from 'react';
import { ApiError } from '../api';
import { useEditor } from '../context';
import { t } from '../i18n';
import type { ObjectDescriptor } from '../types';
import { Modal, Section } from './Modal';
import { ObjectPicker, type Picked } from './ObjectPicker';

const SCOPE_TYPES = [
  { label: 'dcim.site', title: 'Site', icon: 'mdi-domain' },
  { label: 'virtualization.cluster', title: 'Cluster', icon: 'mdi-server-network' },
  { label: 'extras.tag', title: 'Tag', icon: 'mdi-tag-outline' },
];

export interface ScaffoldResult {
  objects: Record<string, ObjectDescriptor>;
  bands: Record<string, string>;
  truncated: boolean;
}

interface Props {
  initial: { site_id: number | null; cluster_id: number | null };
  /** Keys already on the canvas (not added again). */
  present: Set<string>;
  onClose: () => void;
  onApply: (result: ScaffoldResult) => void;
}

const TYPE_LABELS: Array<[string, string]> = [
  ['device', 'Devices'],
  ['virtualmachine', 'Virtual machines'],
  ['service', 'Services'],
  ['application', 'Applications'],
];

/**
 * Canvas assistant: fill the canvas from NetBox. Pick a site, cluster or tag; the hosts, their VMs, services and
 * applications are placed in a grid (host → VM → service → application) with one band per site.
 */
export function CanvasWizard({ initial, present, onClose, onApply }: Props) {
  const { api } = useEditor();
  const [scope, setScope] = useState<Picked>(
    initial.site_id ? { label: 'dcim.site', id: initial.site_id }
      : initial.cluster_id ? { label: 'virtualization.cluster', id: initial.cluster_id }
        : { label: 'dcim.site', id: null },
  );
  const [services, setServices] = useState(true);
  const [applications, setApplications] = useState(true);
  const [result, setResult] = useState<ScaffoldResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (scope.id === null) return;
    setBusy(true);
    setError(null);
    try {
      const param = scope.label === 'dcim.site' ? 'site_id' : scope.label === 'extras.tag' ? 'tag_id' : 'cluster_id';
      setResult(await api.scaffold({ [param]: scope.id, services, applications }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const fresh = result ? Object.values(result.objects).filter((o) => !present.has(o.key)) : [];
  const bandNames = result ? [...new Set(Object.values(result.bands).map((b) => b || t('Other')))].sort() : [];

  return (
    <Modal
      title={t('Canvas assistant')}
      icon="mdi-auto-fix"
      subtitle={t('Builds the drawing from NetBox: hosts, VMs, services and applications in columns, one band per site.')}
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('Cancel')}</button>
          {!result ? (
            <button type="button" className="btn btn-primary" disabled={busy || scope.id === null} onClick={() => void load()}>
              <i className={`mdi ${busy ? 'mdi-loading mdi-spin' : 'mdi-magnify'}`} /> {t('Find objects')}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={!fresh.length} onClick={() => onApply(result)}>
              <i className="mdi mdi-check" /> {t('Place {count} object(s)', { count: fresh.length })}
            </button>
          )}
        </>
      )}
    >
      <div className="nsc-form-grid">
        <Section title={t('Scope')} hint={t('Everything in this site, cluster or with this tag.')}>
          <ObjectPicker
            types={SCOPE_TYPES}
            value={scope}
            onChange={(v) => {
              setScope(v);
              setResult(null);
            }}
            idPrefix="nsc-wizard-scope"
          />
        </Section>
        <Section title={t('Include')}>
          <div className="form-check">
            <input id="nsc-wiz-services" type="checkbox" className="form-check-input" checked={services}
              onChange={(e) => { setServices(e.target.checked); setResult(null); }} />
            <label className="form-check-label" htmlFor="nsc-wiz-services">{t('Services of the hosts')}</label>
          </div>
          <div className="form-check mb-3">
            <input id="nsc-wiz-apps" type="checkbox" className="form-check-input" checked={applications}
              onChange={(e) => { setApplications(e.target.checked); setResult(null); }} />
            <label className="form-check-label" htmlFor="nsc-wiz-apps">{t('Applications of these services')}</label>
          </div>
          {result && (
            <>
              <table className="table table-sm small mb-2">
                <tbody>
                  {TYPE_LABELS.map(([type, label]) => {
                    const all = Object.values(result.objects).filter((o) => o.type === type);
                    const added = all.filter((o) => !present.has(o.key)).length;
                    return (
                      <tr key={type}>
                        <td>{t(label)}</td>
                        <td className="text-end">{added}</td>
                        <td className="text-muted">{all.length > added ? t('({count} already on the canvas)', { count: all.length - added }) : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {bandNames.length > 0 && (
                <div className="small text-muted">{t('Bands: {names}', { names: bandNames.join(', ') })}</div>
              )}
              {result.truncated && (
                <div className="alert alert-warning py-1 px-2 small mt-2 mb-0">{t('Only the first 500 objects are shown; choose a smaller scope.')}</div>
              )}
              {!fresh.length && <div className="small text-muted mt-2">{t('Nothing new to place.')}</div>}
            </>
          )}
        </Section>
      </div>
      {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}
    </Modal>
  );
}
