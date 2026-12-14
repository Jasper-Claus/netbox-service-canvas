import { useMemo, useState } from 'react';
import { KINDS, LINE_COLORS, STATUSES } from '../choices';
import { BULK_FIELDS, bulkPatches, filterFlows, runBulk, sortFlows, type BulkChange, type FlowFilter } from '../connections';
import { useEditor } from '../context';
import { t } from '../i18n';
import type { Flow, ObjectDescriptor } from '../types';

interface Props {
  /** Connections whose both ends are on the canvas. */
  flows: Flow[];
  describe: (key: string) => ObjectDescriptor | null;
  selectedFlowId: number | null;
  /** Select a connection on the canvas (and show it). */
  onSelect: (flow: Flow) => void;
  onClose: () => void;
  /** Called after connections were changed or deleted in NetBox. */
  onChanged: () => void;
  /**
   * Covered by a detail panel (a connection, cable or object is selected): the list stays mounted with its filters and
   * ticks, and shows again when that panel closes – one side panel at a time, so the canvas keeps its room.
   */
  hidden?: boolean;
  /** Filter to start with (line colour legend: one protocol and colour). */
  initialFilter?: FlowFilter;
  /** Line colour of a connection on this canvas, for the colour filter. */
  colorOf?: (flowId: number) => string;
}

const EMPTY_CHANGE: Record<(typeof BULK_FIELDS)[number], string> = { status: '', protocol: '', kind: '', redundancy_group: '' };

/**
 * All connections of the canvas in one list: search and filter, click to show one on the canvas, tick several to
 * change status, protocol, kind, redundancy group or line colour at once, or to delete them.
 */
export function ConnectionList({ flows, describe, selectedFlowId, onSelect, onClose, onChanged, hidden, initialFilter, colorOf }: Props) {
  const { api, perms, readOnly, notify, protocols, edgesEditable, setEdgeStyle } = useEditor();
  const [filter, setFilter] = useState<FlowFilter>(initialFilter ?? {});
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [change, setChange] = useState(EMPTY_CHANGE);
  const [clearGroup, setClearGroup] = useState(false);
  const [busy, setBusy] = useState(false);

  const shown = useMemo(
    () => sortFlows(filterFlows(flows, filter, describe, colorOf), describe), [flows, filter, describe, colorOf],
  );
  const tickedShown = shown.filter((f) => ticked.has(f.id));
  const allTicked = shown.length > 0 && tickedShown.length === shown.length;
  const canChange = !readOnly && perms.change_connection;
  const canDelete = !readOnly && perms.delete_connection;
  const protocolLabel = (value: string) => protocols.find(([v]) => v === value)?.[1] ?? value;

  const toggle = (id: number) => setTicked((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const report = (outcome: { done: number[]; failed: Array<{ id: number; message: string }> }, action: 'changed' | 'deleted') => {
    const vars = {
      count: outcome.done.length,
      total: outcome.done.length + outcome.failed.length,
      list: outcome.failed.map((f) => `#${f.id} (${f.message})`).join(', '),
    };
    if (outcome.failed.length) {
      notify(action === 'changed'
        ? t('{count} of {total} connections changed; failed: {list}', vars)
        : t('{count} of {total} connections deleted; failed: {list}', vars), 'danger');
    } else {
      notify(action === 'changed' ? t('{count} connection(s) changed.', vars) : t('{count} connection(s) deleted.', vars), 'success');
    }
  };

  const applyBulk = async () => {
    const bulk: BulkChange = { ...change, redundancy_group: clearGroup ? '' : change.redundancy_group || undefined };
    const patches = bulkPatches(tickedShown.map((f) => f.id), bulk);
    if (!patches.length) return;
    setBusy(true);
    const byId = new Map(patches.map((p) => [p.id, p.data]));
    const outcome = await runBulk([...byId.keys()], (id) => api.updateConnection(id, byId.get(id)!));
    setBusy(false);
    report(outcome, 'changed');
    setChange(EMPTY_CHANGE);
    setClearGroup(false);
    onChanged();
  };

  const colour = (color: string) => {
    for (const f of tickedShown) setEdgeStyle(f.id, { color });
  };

  const remove = async () => {
    const ids = tickedShown.map((f) => f.id);
    if (!ids.length || !window.confirm(t('Delete {count} connection(s) in NetBox? This cannot be undone here.', { count: ids.length }))) return;
    setBusy(true);
    const outcome = await runBulk(ids, (id) => api.deleteConnection(id));
    setBusy(false);
    report(outcome, 'deleted');
    setTicked(new Set());
    onChanged();
  };

  const hasChange = Object.values(change).some(Boolean) || clearGroup;

  return (
    <aside className="nsc-panel" hidden={hidden}>
      <div className="nsc-panel-head">
        <h6 className="mb-0"><i className="mdi mdi-transit-connection-variant" /> {t('Connections ({count})', { count: flows.length })}</h6>
        <button type="button" className="btn-close" aria-label={t('Close')} onClick={onClose} />
      </div>
      <div className="nsc-panel-body">
        <input
          type="search"
          className="form-control form-control-sm mb-1"
          placeholder={t('Search: name, port, data, group…')}
          value={filter.text ?? ''}
          onChange={(e) => setFilter((f) => ({ ...f, text: e.target.value }))}
        />
        {filter.color !== undefined && (
          <div className="small mb-1">
            <span className="badge bg-secondary-lt">
              <span className="nsc-legend-line" style={filter.color ? { borderTopColor: `#${filter.color}` } : undefined} />
              {filter.color ? `#${filter.color}` : t('Status colour')}
              <button type="button" className="btn-close btn-close-sm ms-1" aria-label={t('remove')}
                onClick={() => setFilter((f) => ({ ...f, color: undefined }))} />
            </span>
          </div>
        )}
        <div className="nsc-conn-filters mb-2">
          <select className="form-select form-select-sm" value={filter.protocol ?? ''} aria-label={t('Protocol')}
            onChange={(e) => setFilter((f) => ({ ...f, protocol: e.target.value || undefined }))}>
            <option value="">{t('All protocols')}</option>
            {protocols.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="form-select form-select-sm" value={filter.status ?? ''} aria-label={t('Status')}
            onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value || undefined }))}>
            <option value="">{t('All statuses')}</option>
            {STATUSES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
          </select>
          <select className="form-select form-select-sm" value={filter.kind ?? ''} aria-label={t('Kind')}
            onChange={(e) => setFilter((f) => ({ ...f, kind: e.target.value || undefined }))}>
            <option value="">{t('All kinds')}</option>
            {KINDS.map(([v]) => <option key={v} value={v}>{v === 'proxy' ? t('Proxy') : t('Uses')}</option>)}
          </select>
        </div>

        <div className="form-check small mb-1">
          <input className="form-check-input" type="checkbox" id="nsc-conn-all" checked={allTicked} disabled={!shown.length}
            onChange={() => setTicked(allTicked ? new Set() : new Set(shown.map((f) => f.id)))} />
          <label className="form-check-label" htmlFor="nsc-conn-all">
            {t('{shown} of {total} shown, {ticked} selected', { shown: shown.length, total: flows.length, ticked: tickedShown.length })}
          </label>
        </div>

        {!shown.length && <p className="text-muted small">{t('No connection matches the filter.')}</p>}
        <ul className="nsc-conn-list">
          {shown.map((f) => (
            <li key={f.id} className={`nsc-conn-row${f.id === selectedFlowId ? ' active' : ''}`} onClick={() => onSelect(f)}>
              <input className="form-check-input mt-1" type="checkbox" checked={ticked.has(f.id)}
                aria-label={t('Select connection #{id}', { id: f.id })}
                onClick={(e) => e.stopPropagation()} onChange={() => toggle(f.id)} />
              <div className="nsc-conn-ends">
                <div className="text-truncate">
                  {describe(f.source)?.name ?? f.source}{' '}
                  <i className={`mdi ${f.direction === 'bi' ? 'mdi-arrow-left-right' : 'mdi-arrow-right'}`} />{' '}
                  {describe(f.target)?.name ?? f.target}
                </div>
                <div className="nsc-conn-meta text-muted text-truncate">
                  {protocolLabel(f.protocol)}{f.port ? ` ${f.port}` : ''}
                  {f.kind === 'proxy' ? ` · ${t('Proxy')}` : ''}
                  {f.status !== 'active' ? ` · ${f.status_label}` : ''}
                  {f.redundancy_group ? ` · ${t('Group')} ${f.redundancy_group}` : ''}
                  {f.data_description ? ` · ${f.data_description}` : ''}
                </div>
              </div>
            </li>
          ))}
        </ul>

        {tickedShown.length > 0 && (canChange || canDelete || edgesEditable) && (
          <div className="nsc-conn-bulk mt-2">
            <div className="small fw-bold mb-1">{t('Change {count} selected', { count: tickedShown.length })}</div>
            {canChange && (
              <fieldset disabled={busy}>
                <div className="nsc-conn-filters mb-1">
                  <select className="form-select form-select-sm" value={change.status} aria-label={t('Status')}
                    onChange={(e) => setChange((c) => ({ ...c, status: e.target.value }))}>
                    <option value="">{t('Status: keep')}</option>
                    {STATUSES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
                  </select>
                  <select className="form-select form-select-sm" value={change.protocol} aria-label={t('Protocol')}
                    onChange={(e) => setChange((c) => ({ ...c, protocol: e.target.value }))}>
                    <option value="">{t('Protocol: keep')}</option>
                    {protocols.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <select className="form-select form-select-sm" value={change.kind} aria-label={t('Kind')}
                    onChange={(e) => setChange((c) => ({ ...c, kind: e.target.value }))}>
                    <option value="">{t('Kind: keep')}</option>
                    {KINDS.map(([v]) => <option key={v} value={v}>{v === 'proxy' ? t('Proxy') : t('Uses')}</option>)}
                  </select>
                </div>
                <div className="d-flex gap-1 align-items-center mb-1">
                  <input className="form-control form-control-sm" placeholder={t('Redundancy group: keep')}
                    value={change.redundancy_group} disabled={clearGroup}
                    onChange={(e) => setChange((c) => ({ ...c, redundancy_group: e.target.value }))} />
                  <div className="form-check small mb-0 text-nowrap">
                    <input className="form-check-input" type="checkbox" id="nsc-conn-cleargroup" checked={clearGroup}
                      onChange={() => setClearGroup((v) => !v)} />
                    <label className="form-check-label" htmlFor="nsc-conn-cleargroup">{t('remove')}</label>
                  </div>
                </div>
                <button type="button" className="btn btn-sm btn-primary w-100 mb-1" disabled={!hasChange} onClick={() => void applyBulk()}>
                  {busy ? t('Saving…') : t('Apply')}
                </button>
              </fieldset>
            )}
            {edgesEditable && (
              <div className="nsc-color-row mb-1" role="group" aria-label={t('Line color')}>
                {LINE_COLORS.map(([c, name]) => (
                  <button key={c} type="button" className="nsc-color-swatch" style={{ background: `#${c}` }}
                    title={t(name)} onClick={() => colour(c)} />
                ))}
                <button type="button" className="btn btn-sm btn-link p-0 ms-1" onClick={() => colour('')}>{t('Status colour')}</button>
              </div>
            )}
            {canDelete && (
              <button type="button" className="btn btn-sm btn-outline-danger w-100" disabled={busy} onClick={() => void remove()}>
                <i className="mdi mdi-delete-outline" /> {t('Delete selected')}
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
