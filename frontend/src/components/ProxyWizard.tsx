import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api';
import { STATUSES } from '../choices';
import { useEditor } from '../context';
import { parseKey } from '../graph';
import { t } from '../i18n';
import { suggestConnection } from '../smart';
import type { Flow, Hop, ObjectDescriptor } from '../types';
import { Modal, Section } from './Modal';
import { nodeIcon } from './ObjectNode';

interface Props {
  proxy: ObjectDescriptor;
  /** Objects on the canvas that can sit behind the proxy (services and applications). */
  candidates: ObjectDescriptor[];
  flows: Flow[];
  describe: (key: string) => ObjectDescriptor | null;
  onClose: () => void;
  onDone: (created: number) => void;
}

/**
 * Proxy assistant: put several applications/services behind one reverse proxy in one go. Every new connection gets
 * kind "proxy", the port of its target and – optionally – the same hops as an existing proxy connection (e.g. tunnel
 * and VM of a Pangolin setup), so a whole site is modelled with a few clicks.
 */
export function ProxyWizard({ proxy, candidates, flows, describe, onClose, onDone }: Props) {
  const { api, notify } = useEditor();
  const behind = useMemo(
    () => new Set(flows.filter((f) => f.source === proxy.key && f.kind === 'proxy').map((f) => f.target)),
    [flows, proxy.key],
  );
  const hopSources = useMemo(
    () => flows.filter((f) => f.source === proxy.key && f.kind === 'proxy' && (f.hop_count ?? 0) > 0),
    [flows, proxy.key],
  );
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [copyFrom, setCopyFrom] = useState<number | null>(hopSources[0]?.id ?? null);
  const [templateHops, setTemplateHops] = useState<Hop[]>([]);
  const [status, setStatus] = useState('active');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (copyFrom === null) {
      setTemplateHops([]);
      return;
    }
    let cancelled = false;
    api.hops(copyFrom)
      .then((r) => { if (!cancelled) setTemplateHops([...r.results].sort((a, b) => a.order - b.order)); })
      .catch(() => { if (!cancelled) setTemplateHops([]); });
    return () => { cancelled = true; };
  }, [api, copyFrom]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return candidates
      .filter((c) => c.key !== proxy.key && (c.type === 'service' || c.type === 'application'))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.service?.parent_name ?? '').toLowerCase().includes(q))
      .sort((a, b) => Number(behind.has(a.key)) - Number(behind.has(b.key)) || a.name.localeCompare(b.name));
  }, [candidates, proxy.key, query, behind]);

  const toggle = (key: string) => setPicked((s) => {
    const next = new Set(s);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  const submit = async () => {
    setBusy(true);
    setError(null);
    const src = parseKey(proxy.key)!;
    let created = 0;
    try {
      for (const key of picked) {
        const target = describe(key);
        const tg = parseKey(key);
        if (!target || !tg) continue;
        const s = suggestConnection(proxy, target, describe);
        const conn = await api.createConnection({
          source_type: src.label, source_id: src.id, target_type: tg.label, target_id: tg.id,
          protocol: s.protocol === 'tcp' ? 'http' : s.protocol, port: s.port, direction: 'uni', status, kind: 'proxy',
          data_description: '', description: '',
        });
        for (const hop of templateHops) {
          await api.addHop(conn.id, hop.object_type, hop.object_id, hop.note);
        }
        created += 1;
        setProgress(created);
      }
      onDone(created);
    } catch (e) {
      const message = e instanceof ApiError ? e.message : String(e);
      if (created) notify(t('{count} connection(s) created before the error.', { count: created }), 'info');
      setError(message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('Proxy assistant')}
      icon="mdi-router-network"
      subtitle={t('Put several applications behind {proxy} at once: every target gets a "proxy" connection with its own port.', { proxy: proxy.name })}
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={busy || picked.size === 0} onClick={() => void submit()}>
            <i className="mdi mdi-check" />{' '}
            {busy
              ? t('Creating {done}/{total}…', { done: progress, total: picked.size })
              : t('Create {count} connection(s)', { count: picked.size })}
          </button>
        </>
      )}
    >
      <div className="nsc-form-grid">
        <Section title={t('Targets')} hint={t('Services and applications on this canvas.')}>
          <input className="form-control form-control-sm mb-2" placeholder={t('Filter…')} value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label={t('Filter…')} />
          <div className="nsc-wizard-list">
            {list.map((c) => {
              const already = behind.has(c.key);
              const s = suggestConnection(proxy, c, describe);
              return (
                <label key={c.key} className={`nsc-wizard-item${already ? ' text-muted' : ''}`}>
                  <input type="checkbox" className="form-check-input me-2" checked={picked.has(c.key)} disabled={already}
                    onChange={() => toggle(c.key)} />
                  <i className={`mdi ${nodeIcon(c)} me-1`} />
                  <span className="flex-grow-1 text-truncate">
                    {c.name}
                    {c.service?.parent_name && <span className="text-muted"> · {c.service.parent_name}</span>}
                  </span>
                  <span className="small text-muted">
                    {already ? t('already behind the proxy') : s.port ? `${s.port}` : '–'}
                  </span>
                </label>
              );
            })}
            {!list.length && <div className="small text-muted p-2">{t('No services or applications on this canvas.')}</div>}
          </div>
          <div className="d-flex gap-2 mt-2">
            <button type="button" className="btn btn-sm btn-ghost-secondary"
              onClick={() => setPicked(new Set(list.filter((c) => !behind.has(c.key)).map((c) => c.key)))}>{t('Select all')}</button>
            <button type="button" className="btn btn-sm btn-ghost-secondary" onClick={() => setPicked(new Set())}>{t('Select none')}</button>
          </div>
        </Section>
        <Section title={t('Settings')}>
          <div className="mb-3">
            <label className="form-label" htmlFor="nsc-wiz-hops">{t('Copy hops from')}</label>
            <select id="nsc-wiz-hops" className="form-select" value={copyFrom ?? ''}
              onChange={(e) => setCopyFrom(e.target.value ? Number(e.target.value) : null)}>
              <option value="">{t('No hops')}</option>
              {hopSources.map((f) => (
                <option key={f.id} value={f.id}>
                  {describe(f.target)?.name ?? f.target} ({t('{count} hop(s)', { count: f.hop_count ?? 0 })})
                </option>
              ))}
            </select>
            {templateHops.length > 0 && (
              <ol className="small text-muted mt-1 mb-0 ps-3">
                {templateHops.map((h) => <li key={h.id}>{h.object?.display ?? `${h.object_type} #${h.object_id}`}</li>)}
              </ol>
            )}
            {!hopSources.length && (
              <div className="form-text">{t('Tip: give one proxy connection its hops (e.g. tunnel and VM) first, then copy them here to all others.')}</div>
            )}
          </div>
          <div>
            <label className="form-label" htmlFor="nsc-wiz-status">Status</label>
            <select id="nsc-wiz-status" className="form-select" value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUSES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
            </select>
          </div>
        </Section>
      </div>
      {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}
    </Modal>
  );
}
