import { useMemo, useState, type ReactNode } from 'react';
import { rankSpof, type Impact } from '../graph';
import { t } from '../i18n';
import { APPLICATION_CRITICALITIES } from '../choices';
import { affectedUrls, impactCsv, impactMarkdown, impactRows, type ReportRole } from '../report';
import type { GraphEdges, ObjectDescriptor } from '../types';
import { downloadDataUrl, safeHref, slugify } from '../util';
import { nodeIcon } from './ObjectNode';

export type AnalysisTab = 'impact' | 'spof' | 'check' | 'compare';

interface Props {
  tab: AnalysisTab;
  onTab: (tab: AnalysisTab) => void;
  impact: Impact | null;
  roots: string[];
  onSetRoots: (keys: string[]) => void;
  describe: (key: string) => ObjectDescriptor | null;
  /** Keys of the objects on the canvas (SPOF candidates). */
  objectKeys: string[];
  edges: GraphEdges;
  canvasName: string;
  onSelectObject: (key: string) => void;
  onClose: () => void;
  /** Content of the data check tab (rendered by the caller). */
  checkContent?: ReactNode;
  /** Revision comparison (tab "Compare"). */
  compareContent?: ReactNode;
  checkCount?: number;
}

const ROLE_COLORS: Record<ReportRole, string> = {
  failed: '#d63939',
  direct: '#d63939',
  indirect: '#f76707',
  unreachable: '#f59f00',
  degraded: '#fab005',
};

export function roleLabel(role: ReportRole): string {
  return {
    failed: t('Failed'),
    direct: t('Fails with it'),
    indirect: t('Affected (depends on it)'),
    unreachable: t('Unreachable'),
    degraded: t('Degraded (less redundancy)'),
  }[role];
}

function downloadText(text: string, filename: string, mime: string) {
  downloadDataUrl(`data:${mime};charset=utf-8,${encodeURIComponent(text)}`, filename);
}

export function AnalysisPanel(p: Props) {
  const [copied, setCopied] = useState(false);
  const rows = useMemo(() => (p.impact ? impactRows(p.impact, p.describe) : []), [p.impact, p.describe]);
  const urls = useMemo(() => affectedUrls(rows), [rows]);
  const spof = useMemo(
    () => (p.tab === 'spof'
      ? rankSpof(p.objectKeys, p.edges, 15, (key) => p.describe(key)?.application?.criticality)
      : []),
    [p.tab, p.objectKeys, p.edges, p.describe],
  );
  const name = (key: string) => p.describe(key)?.name ?? key;

  const markdown = () => impactMarkdown(rows, {
    title: t('Failure report: {names}', { names: p.roots.map(name).join(', ') }),
    canvas: t('Canvas: {name}', { name: p.canvasName }),
    roleLabel,
    urlsHeading: t('Affected web addresses'),
    criticalityLabel: (v) => t(APPLICATION_CRITICALITIES.find(([value]) => value === v)?.[1] ?? v),
  });
  const fileBase = `${slugify(p.canvasName)}-impact`;

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdown());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      downloadText(markdown(), `${fileBase}.md`, 'text/markdown');
    }
  };

  return (
    <aside className="nsc-panel nsc-analysis" aria-label={t('Analysis')}>
      <div className="nsc-panel-head">
        <h6 className="mb-0"><i className="mdi mdi-chart-timeline-variant-shimmer" /> {t('Analysis')}</h6>
        <button type="button" className="btn-close" aria-label={t('Close')} onClick={p.onClose} />
      </div>
      <div className="nsc-panel-tabs">
        <button type="button" className={p.tab === 'impact' ? 'active' : ''} onClick={() => p.onTab('impact')}>
          <i className="mdi mdi-lightning-bolt" /> {t('Failure')}
        </button>
        <button type="button" className={p.tab === 'spof' ? 'active' : ''} onClick={() => p.onTab('spof')}>
          <i className="mdi mdi-podium" /> SPOF
        </button>
        <button type="button" className={p.tab === 'check' ? 'active' : ''} onClick={() => p.onTab('check')}>
          <i className="mdi mdi-clipboard-check-outline" /> {t('Data check')}
          {!!p.checkCount && <span className="badge text-bg-warning ms-1">{p.checkCount}</span>}
        </button>
        {p.compareContent && (
          <button type="button" className={p.tab === 'compare' ? 'active' : ''} onClick={() => p.onTab('compare')}
            title={t('Compare revisions')}>
            <i className="mdi mdi-compare-horizontal" /> {t('Compare')}
          </button>
        )}
      </div>
      <div className="nsc-panel-body">
        {p.tab === 'impact' && (
          !p.impact ? (
            <p className="small text-muted">
              {t('Select an object and click "Impact analysis". Add more objects with "Add to failure" to simulate several failures at once.')}
            </p>
          ) : (
            <>
              <div className="small text-muted mb-1">{t('Failed objects')}</div>
              <div className="d-flex flex-wrap gap-1 mb-2">
                {p.roots.map((k) => (
                  <span key={k} className="nsc-impact-chip">
                    <button type="button" className="btn btn-link btn-sm p-0" onClick={() => p.onSelectObject(k)}>{name(k)}</button>
                    <button type="button" className="btn-close btn-close-sm" aria-label={t('Remove')}
                      onClick={() => p.onSetRoots(p.roots.filter((r) => r !== k))} />
                  </span>
                ))}
              </div>
              <div className="nsc-analysis-summary mb-2">
                {(['direct', 'indirect', 'unreachable'] as ReportRole[]).map((role) => (
                  <div key={role} style={{ ['--nsc-role' as string]: ROLE_COLORS[role] }}>
                    <strong>{rows.filter((r) => r.role === role).length}</strong>
                    <span>{roleLabel(role)}</span>
                  </div>
                ))}
              </div>
              <div className="btn-group btn-group-sm mb-3 flex-wrap">
                <button type="button" className="btn btn-outline-secondary" onClick={() => void copyMarkdown()}>
                  <i className={`mdi ${copied ? 'mdi-check' : 'mdi-content-copy'}`} /> {copied ? t('Copied') : 'Markdown'}
                </button>
                <button type="button" className="btn btn-outline-secondary"
                  onClick={() => downloadText(markdown(), `${fileBase}.md`, 'text/markdown')}>
                  <i className="mdi mdi-download" /> .md
                </button>
                <button type="button" className="btn btn-outline-secondary"
                  onClick={() => downloadText(impactCsv(rows, roleLabel), `${fileBase}.csv`, 'text/csv')}>
                  <i className="mdi mdi-download" /> CSV
                </button>
                <button type="button" className="btn btn-outline-danger" onClick={() => p.onSetRoots([])}>
                  {t('End')}
                </button>
              </div>
              {urls.length > 0 && (
                <>
                  <div className="small fw-semibold mb-1">{t('Affected web addresses')}</div>
                  <ul className="list-unstyled small mb-3">
                    {urls.map((u) => (
                      <li key={u} className="text-truncate">
                        <i className="mdi mdi-web me-1" />
                        <a href={safeHref(u)} target="_blank" rel="noreferrer">{u}</a>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {(['direct', 'indirect', 'unreachable', 'degraded'] as ReportRole[]).map((role) => {
                const group = rows.filter((r) => r.role === role);
                if (!group.length) return null;
                return (
                  <div key={role} className="mb-2">
                    <div className="small fw-semibold" style={{ color: ROLE_COLORS[role] }}>{roleLabel(role)} ({group.length})</div>
                    <ul className="list-unstyled small mb-0">
                      {group.map((r) => {
                        const d = p.describe(r.key);
                        return (
                          <li key={r.key}>
                            <button type="button" className="btn btn-link btn-sm p-0 text-start text-truncate mw-100"
                              onClick={() => p.onSelectObject(r.key)}>
                              {d && <i className={`mdi ${nodeIcon(d)} me-1`} />}{r.name}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
              {!rows.some((r) => r.role !== 'failed' && r.role !== 'degraded') && (
                <p className="small text-muted">{t('Nothing else on this canvas is affected.')}</p>
              )}
            </>
          )
        )}

        {p.tab === 'spof' && (
          <>
            <p className="small text-muted">
              {t('Single points of failure: each object on the canvas fails on its own; the list shows which failure affects the most other objects.')}{' '}
              {t('Applications count by their criticality (high 5, medium 2).')}
            </p>
            {!spof.length && <p className="small text-muted">{t('No object affects any other object.')}</p>}
            <ol className="nsc-spof-list small ps-3">
              {spof.map((s) => {
                const d = p.describe(s.key);
                const max = spof[0].total;
                return (
                  <li key={s.key}>
                    <button type="button" className="btn btn-link btn-sm p-0 text-start" title={t('Show the impact of this failure')}
                      onClick={() => {
                        p.onSetRoots([s.key]);
                        p.onTab('impact');
                      }}>
                      {d && <i className={`mdi ${nodeIcon(d)} me-1`} />}{d?.name ?? s.key}
                    </button>
                    <div className="nsc-spof-bar" title={t('{direct} fail with it, {indirect} affected, {unreachable} unreachable', {
                      direct: s.direct, indirect: s.indirect, unreachable: s.unreachable,
                    })}>
                      <span style={{ width: `${(100 * s.direct) / max}%`, background: ROLE_COLORS.direct }} />
                      <span style={{ width: `${(100 * s.indirect) / max}%`, background: ROLE_COLORS.indirect }} />
                      <span style={{ width: `${(100 * s.unreachable) / max}%`, background: ROLE_COLORS.unreachable }} />
                      <em>{s.total}</em>
                    </div>
                    {s.critical > 0 && (
                      <span className="nsc-crit nsc-crit-high" title={t('Affected applications of high criticality')}>
                        {t('{count} critical', { count: s.critical })}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}

        {p.tab === 'check' && p.checkContent}
        {p.tab === 'compare' && p.compareContent}
      </div>
    </aside>
  );
}
