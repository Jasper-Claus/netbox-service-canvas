import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import { useEditor } from '../context';
import { t } from '../i18n';
import type { DiffRef, DiffStatus, RevisionBrief, RevisionDiff } from '../types';

interface Props {
  /** Report the comparison shown (null: none), so the canvas can highlight it. */
  onDiff: (diff: RevisionDiff | null) => void;
  diff: RevisionDiff | null;
  onSelectObject: (key: string) => void;
}

const STATUS_ICON: Record<DiffStatus, string> = {
  added: 'mdi-plus-circle',
  removed: 'mdi-minus-circle',
  changed: 'mdi-circle-edit-outline',
};

const STATUS_TEXT: Record<DiffStatus, string> = {
  added: 'added',
  removed: 'removed',
  changed: 'changed',
};

/** Labels of the changed fields (English source texts, translated with t()). */
const CHANGE_TEXT: Record<string, string> = {
  position: 'moved',
  width: 'size',
  height: 'size',
  group: 'group',
  color: 'colour',
  protocol: 'protocol',
  port: 'port',
  direction: 'direction',
  kind: 'kind',
  status: 'status',
  redundancy_group: 'redundancy group',
  data_description: 'data',
  description: 'description',
  hops: 'hops',
  line: 'line',
  x: 'moved',
  y: 'moved',
  collapsed: 'collapsed',
};

function changesText(changes: string[]): string {
  return [...new Set(changes.map((c) => t(CHANGE_TEXT[c] ?? c)))].join(', ');
}

/**
 * Compare a revision with the canvas as it is now (highlighted on the canvas) or with a later revision (list only).
 */
export function RevisionCompare({ onDiff, diff, onSelectObject }: Props) {
  const { api } = useEditor();
  const [revisions, setRevisions] = useState<RevisionBrief[] | null>(null);
  const [from, setFrom] = useState<number | ''>('');
  const [to, setTo] = useState<number | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.listRevisions()
      .then((list) => {
        if (cancelled) return;
        setRevisions(list);
        if (list.length) setFrom(list[0].id);
      })
      .catch((e: Error) => !cancelled && setError(e instanceof ApiError ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Clear the highlight when the comparison is closed
  useEffect(() => () => onDiff(null), [onDiff]);

  const run = async () => {
    if (from === '') return;
    setBusy(true);
    setError(null);
    try {
      onDiff(await api.compareRevision(from, to === '' ? undefined : to));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (error && !revisions) return <div className="alert alert-danger py-1 small">{error}</div>;
  if (!revisions) return <div className="text-muted small">{t('Loading…')}</div>;
  if (!revisions.length) {
    return <p className="small text-muted">{t('No revisions yet. Save one with "Save revision" to compare later states with it.')}</p>;
  }

  const fromNumber = revisions.find((r) => r.id === from)?.number ?? 0;
  const label = (r: RevisionBrief) => `${t('Revision {number}', { number: r.number })}${r.note ? ` – ${r.note}` : ''}`;
  const refLink = (ref: DiffRef) => (ref.key
    ? <button type="button" className="btn btn-link btn-sm p-0 text-start" onClick={() => onSelectObject(ref.key!)}>{ref.name}</button>
    : <span>{ref.name}</span>);
  const total = diff ? diff.nodes.length + diff.connections.length + diff.groups.length + diff.notes.length : 0;

  return (
    <div className="nsc-compare small">
      <p className="text-muted">
        {t('Compare a saved revision with the canvas as it is now (highlighted on the canvas) or with a later revision.')}
      </p>
      <div className="row g-2 mb-2">
        <div className="col-6">
          <label className="form-label small" htmlFor="nsc-compare-from">{t('From')}</label>
          <select id="nsc-compare-from" className="form-select form-select-sm" value={from}
            onChange={(e) => {
              setFrom(Number(e.target.value));
              setTo('');
            }}>
            {revisions.map((r) => <option key={r.id} value={r.id}>{label(r)}</option>)}
          </select>
        </div>
        <div className="col-6">
          <label className="form-label small" htmlFor="nsc-compare-to">{t('To')}</label>
          <select id="nsc-compare-to" className="form-select form-select-sm" value={to}
            onChange={(e) => setTo(e.target.value === '' ? '' : Number(e.target.value))}>
            <option value="">{t('Now (this canvas)')}</option>
            {revisions.filter((r) => r.number > fromNumber).map((r) => <option key={r.id} value={r.id}>{label(r)}</option>)}
          </select>
        </div>
      </div>
      <div className="d-flex gap-2 mb-2">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy || from === ''} onClick={() => void run()}>
          <i className={`mdi ${busy ? 'mdi-loading mdi-spin' : 'mdi-compare-horizontal'}`} /> {t('Compare')}
        </button>
        {diff && (
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => onDiff(null)}>
            {t('Clear')}
          </button>
        )}
      </div>
      {error && <div className="alert alert-danger py-1 small">{error}</div>}

      {diff && (
        <>
          <div className="nsc-compare-legend mb-2">
            <span className="nsc-diff-added"><i className={`mdi ${STATUS_ICON.added}`} /> {t('added')}</span>
            <span className="nsc-diff-removed"><i className={`mdi ${STATUS_ICON.removed}`} /> {t('removed')}</span>
            <span className="nsc-diff-changed"><i className={`mdi ${STATUS_ICON.changed}`} /> {t('changed')}</span>
          </div>
          {!total && <p className="text-muted">{t('No differences.')}</p>}
          {!!diff.nodes.length && (
            <>
              <h6 className="small text-uppercase text-muted">{t('Objects')} ({diff.nodes.length})</h6>
              <ul className="list-unstyled nsc-compare-list">
                {diff.nodes.map((n) => (
                  <li key={`${n.kind}:${n.name}`} className={`nsc-diff-${n.status}`}>
                    <i className={`mdi ${STATUS_ICON[n.status]}`} title={t(STATUS_TEXT[n.status])} />{' '}
                    {refLink(n)} <span className="text-muted">({n.kind})</span>
                    {!!n.changes.length && <span className="text-muted"> – {changesText(n.changes)}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!!diff.connections.length && (
            <>
              <h6 className="small text-uppercase text-muted">{t('Connections')} ({diff.connections.length})</h6>
              <ul className="list-unstyled nsc-compare-list">
                {diff.connections.map((c) => (
                  <li key={`${c.source.kind}:${c.source.name}|${c.target.kind}:${c.target.name}|${c.protocol}|${c.port ?? ''}`}
                    className={`nsc-diff-${c.status}`}>
                    <i className={`mdi ${STATUS_ICON[c.status]}`} title={t(STATUS_TEXT[c.status])} />{' '}
                    {refLink(c.source)} → {refLink(c.target)}
                    <span className="text-muted"> {c.protocol.toUpperCase()}{c.port ? ` ${c.port}` : ''}</span>
                    {!!c.changes.length && <span className="text-muted"> – {changesText(c.changes)}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!!(diff.groups.length + diff.notes.length) && (
            <>
              <h6 className="small text-uppercase text-muted">{t('Groups and notes')} ({diff.groups.length + diff.notes.length})</h6>
              <ul className="list-unstyled nsc-compare-list">
                {diff.groups.map((g) => (
                  <li key={`g:${g.name}`} className={`nsc-diff-${g.status}`}>
                    <i className={`mdi ${STATUS_ICON[g.status]}`} /> {g.name}
                    {!!g.changes.length && <span className="text-muted"> – {changesText(g.changes)}</span>}
                  </li>
                ))}
                {diff.notes.map((n) => (
                  <li key={`n:${n.text}`} className={`nsc-diff-${n.status}`}>
                    <i className={`mdi ${STATUS_ICON[n.status]}`} /> <i className="mdi mdi-note-outline" /> {n.text.slice(0, 60)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
