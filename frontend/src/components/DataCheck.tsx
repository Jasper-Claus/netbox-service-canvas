import { useState } from 'react';
import { ApiError } from '../api';
import { useEditor } from '../context';
import type { FixAction, Issue } from '../datacheck';
import { t } from '../i18n';

interface Props {
  issues: Issue[];
  onSelectObject: (key: string) => void;
  onSelectFlow: (id: number) => void;
  /** Reload the graph after a fix. */
  onFixed: () => void;
}

const DISMISS_KEY = 'nsc-datacheck-dismissed';

function loadDismissed(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(DISMISS_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export function DataCheck({ issues, onSelectObject, onSelectFlow, onFixed }: Props) {
  const { api, perms, readOnly, notify } = useEditor();
  const [busy, setBusy] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(loadDismissed);
  const [showHidden, setShowHidden] = useState(false);

  const allowed = (action: FixAction) => !readOnly && (
    action.type === 'delete' ? perms.delete_connection
      : action.type === 'update' ? perms.change_connection
        // NetBox checks the VPN permissions itself
        : action.type === 'tunnel-termination' ? true
          : perms.change_connection && perms.delete_connection
  );

  const apply = async (issue: Issue) => {
    if (!issue.fix) return;
    const { action } = issue.fix;
    setBusy(issue.id);
    try {
      if (action.type === 'delete') await api.deleteConnection(action.flowId);
      else if (action.type === 'update') await api.updateConnection(action.flowId, action.data);
      else if (action.type === 'tunnel-termination') {
        await api.createTunnelTermination(action.name, action.interfaceType, action.interfaceId, action.outsideIpId);
      } else {
        await api.updateConnection(action.keepId, { direction: 'bi' });
        await api.deleteConnection(action.deleteId);
      }
      notify(t('Fixed.'), 'success');
      onFixed();
    } catch (e) {
      notify(e instanceof ApiError ? e.message : String(e), 'danger');
    } finally {
      setBusy(null);
    }
  };

  const toggleDismiss = (id: string) => {
    setDismissed((d) => {
      const next = new Set(d);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        window.localStorage.setItem(DISMISS_KEY, JSON.stringify([...next]));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  };

  const visible = issues.filter((i) => showHidden || !dismissed.has(i.id));
  const hiddenCount = issues.filter((i) => dismissed.has(i.id)).length;

  return (
    <>
      <p className="small text-muted">
        {t('Hints on typical modelling mistakes on this canvas. Fixes change the data in NetBox.')}
      </p>
      {!visible.length && (
        <div className="alert alert-success py-2 small">
          <i className="mdi mdi-check-circle-outline" /> {t('No problems found.')}
        </div>
      )}
      {visible.map((issue) => {
        const params = Object.fromEntries(Object.entries(issue.params).map(([k, v]) => [k, String(v)]));
        return (
          <div key={issue.id} className="nsc-check-item"
            style={{ ['--nsc-check' as string]: issue.severity === 'warning' ? '#f59f00' : '#4299e1', opacity: dismissed.has(issue.id) ? 0.55 : 1 }}>
            <div className="mb-1">
              <i className={`mdi ${issue.severity === 'warning' ? 'mdi-alert-outline' : 'mdi-information-outline'} me-1`} />
              {t(issue.text, params)}
            </div>
            <div className="d-flex flex-wrap gap-1">
              {issue.fix && allowed(issue.fix.action) && (
                <button type="button" className="btn btn-sm btn-primary py-0" disabled={busy !== null} onClick={() => void apply(issue)}>
                  <i className={`mdi ${busy === issue.id ? 'mdi-loading mdi-spin' : 'mdi-auto-fix'}`} /> {t(issue.fix.label, params)}
                </button>
              )}
              {issue.flowId !== undefined ? (
                <button type="button" className="btn btn-sm btn-outline-secondary py-0" onClick={() => onSelectFlow(issue.flowId!)}>
                  {t('Show connection')}
                </button>
              ) : (
                <button type="button" className="btn btn-sm btn-outline-secondary py-0" onClick={() => onSelectObject(issue.keys[0])}>
                  {t('Show')}
                </button>
              )}
              <button type="button" className="btn btn-sm btn-ghost-secondary py-0" onClick={() => toggleDismiss(issue.id)}
                title={t('Hide this hint (stored in this browser)')}>
                {dismissed.has(issue.id) ? t('Show again') : t('Ignore')}
              </button>
            </div>
          </div>
        );
      })}
      {hiddenCount > 0 && (
        <button type="button" className="btn btn-sm btn-link p-0" onClick={() => setShowHidden((s) => !s)}>
          {showHidden ? t('Hide ignored hints') : t('Show {count} ignored hint(s)', { count: hiddenCount })}
        </button>
      )}
    </>
  );
}

/** Issues that are not dismissed (for the badge). */
export function openIssueCount(issues: Issue[]): number {
  const dismissed = loadDismissed();
  return issues.filter((i) => !dismissed.has(i.id)).length;
}
