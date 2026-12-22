import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import type { ObjectDescriptor } from '../types';
import { CanvasSearch } from './CanvasSearch';
import type { AlignMode } from '../align';
export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

interface Props {
  readOnly: boolean;
  canEdit: boolean;
  canEditLayout: boolean;
  canEditGroups: boolean;
  onToggleReadOnly: () => void;
  saveState: SaveState;
  autosave: boolean;
  onToggleAutosave: () => void;
  onSave: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  snap: boolean;
  guides: boolean;
  onToggleGuides: () => void;
  /** Number of selected objects and notes (align needs two, distribute three). */
  selectionCount: number;
  onAlign: (mode: AlignMode) => void;
  onToggleSnap: () => void;
  minimap: boolean;
  onToggleMinimap: () => void;
  showRunsOn: boolean;
  onToggleRunsOn: () => void;
  showCables: boolean;
  onToggleCables: () => void;
  sidebar: boolean;
  onToggleSidebar: () => void;
  onAddGroup: () => void;
  /** Arrange automatically: whole canvas (columns or rows) or only the selected objects. */
  onAutoLayout: (mode: { direction?: 'RIGHT' | 'DOWN'; selection?: boolean }) => void;
  /** Connection list panel (filter, select, change several at once). */
  connectionsOpen: boolean;
  onToggleConnections: () => void;
  onAddMissing: () => void;
  /** Canvas assistant: place the objects of a site, cluster or tag. */
  onCanvasWizard: () => void;
  onFitView: () => void;
  onExport: (format: 'png' | 'svg') => void;
  onExportPdf: () => void;
  onExportExcalidraw: () => void;
  onExportDrawio: () => void;
  /** URL of the YAML export (text you can edit and import again). */
  exportYamlUrl: string;
  onImportYaml: () => void;
  /** Footer (title block) toggle and revisions; absent = no permission */
  footerOn: boolean;
  onToggleFooter?: () => void;
  onSaveRevision?: () => void;
  impactName: string | null;
  onClearImpact: () => void;
  analysisOpen: boolean;
  onToggleAnalysis: () => void;
  /** Show the failure report (click on the impact chip). */
  onOpenImpact: () => void;
  onReload: () => void;
  busy: boolean;
  searchObjects: ObjectDescriptor[];
  onSearchPick: (key: string) => void;
}

const SAVE_LABELS: Record<SaveState, { text: string; cls: string; icon: string }> = {
  saved: { text: 'Saved', cls: 'text-success', icon: 'mdi-check-circle-outline' },
  dirty: { text: 'Unsaved', cls: 'text-warning', icon: 'mdi-circle-edit-outline' },
  saving: { text: 'Saving…', cls: 'text-muted', icon: 'mdi-loading mdi-spin' },
  error: { text: 'Saving failed', cls: 'text-danger', icon: 'mdi-alert-circle-outline' },
};

function ToggleButton({ active, onClick, icon, title }: { active: boolean; onClick: () => void; icon: string; title: string }) {
  return (
    <button
      type="button"
      className={`btn btn-sm ${active ? 'btn-secondary' : 'btn-outline-secondary'}`}
      onClick={onClick}
      title={title}
      aria-pressed={active}
    >
      <i className={`mdi ${icon}`} />
    </button>
  );
}

/** A small dropdown menu (own state: the editor does not rely on Bootstrap's JavaScript). */
function Menu({ icon, label, disabled, children }: { icon: string; label: string; disabled?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div className="btn-group nsc-menu" ref={ref}>
      <button type="button" className={`btn btn-sm btn-outline-secondary dropdown-toggle${open ? ' active' : ''}`}
        aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <i className={`mdi ${icon}`} /> {label}
      </button>
      {open && (
        // A click on an item runs it and closes the menu
        <div className="dropdown-menu show" onClick={() => setOpen(false)}>{children}</div>
      )}
    </div>
  );
}

function MenuItem({ icon, text, onClick }: { icon: string; text: string; onClick: () => void }) {
  return (
    <button type="button" className="dropdown-item" onClick={onClick}>
      <i className={`mdi ${icon} me-1`} /> {text}
    </button>
  );
}

const ALIGN_BUTTONS: Array<[AlignMode, string, string, number]> = [
  ['left', 'mdi-align-horizontal-left', 'Align left edges', 2],
  ['center', 'mdi-align-horizontal-center', 'Align centres (vertical line)', 2],
  ['right', 'mdi-align-horizontal-right', 'Align right edges', 2],
  ['top', 'mdi-align-vertical-top', 'Align top edges', 2],
  ['middle', 'mdi-align-vertical-center', 'Align middles (horizontal line)', 2],
  ['bottom', 'mdi-align-vertical-bottom', 'Align bottom edges', 2],
  ['distribute-h', 'mdi-distribute-horizontal-center', 'Space evenly left to right', 3],
  ['distribute-v', 'mdi-distribute-vertical-center', 'Space evenly top to bottom', 3],
];

export function Toolbar(p: Props) {
  const save = SAVE_LABELS[p.saveState];
  const layoutEditable = !p.readOnly && p.canEditLayout;
  return (
    <div className="nsc-toolbar">
      <ToggleButton active={p.sidebar} onClick={p.onToggleSidebar} icon="mdi-dock-left" title={t('Show/hide sidebar')} />
      {p.canEdit && (
        <button
          type="button"
          className={`btn btn-sm ${p.readOnly ? 'btn-outline-secondary' : 'btn-primary'}`}
          onClick={p.onToggleReadOnly}
          title={p.readOnly ? t('Enable editing') : t('View only')}
        >
          <i className={`mdi ${p.readOnly ? 'mdi-lock-outline' : 'mdi-pencil'}`} /> {p.readOnly ? t('View only') : t('Edit')}
        </button>
      )}
      {!p.canEdit && (
        <span className="badge text-bg-secondary"><i className="mdi mdi-lock-outline" /> {t('View only')}</span>
      )}

      <div className="btn-group">
        {layoutEditable && p.canEditGroups && (
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={p.onAddGroup} title={t('Add group (selected nodes are moved into it)')}>
            <i className="mdi mdi-group" /> {t('Group')}
          </button>
        )}
        {layoutEditable && (
          <Menu icon="mdi-auto-fix" label={t('Auto layout')} disabled={p.busy}>
            <MenuItem icon="mdi-arrow-right-bold-outline" text={t('Columns: network → hosts → services')}
              onClick={() => p.onAutoLayout({ direction: 'RIGHT' })} />
            <MenuItem icon="mdi-arrow-down-bold-outline" text={t('Rows: network at the top, services below')}
              onClick={() => p.onAutoLayout({ direction: 'DOWN' })} />
            <div className="dropdown-divider" />
            <button type="button" className="dropdown-item" disabled={p.selectionCount < 2}
              onClick={() => p.onAutoLayout({ selection: true })}
              title={t('Arrange only the selected objects; everything else stays where it is')}>
              <i className="mdi mdi-selection-ellipse-arrow-inside me-1" /> {t('Only the selection')}
            </button>
          </Menu>
        )}
        {layoutEditable && (
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={p.onAddMissing} disabled={p.busy} title={t('Add related services, hosts and connection peers')}>
            <i className="mdi mdi-plus-network-outline" /> {t('Add missing')}
          </button>
        )}
        {layoutEditable && (
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={p.onCanvasWizard} disabled={p.busy}
            title={t('Canvas assistant: add a site, cluster or tag from NetBox, arranged in columns')}>
            <i className="mdi mdi-wizard-hat" /> {t('Assistant')}
          </button>
        )}
      </div>

      {layoutEditable && p.selectionCount >= 2 && (
        <div className="btn-group" role="group" aria-label={t('Align selection')}>
          {ALIGN_BUTTONS.map(([mode, icon, title, min]) => (
            <button
              key={mode}
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={() => p.onAlign(mode)}
              disabled={p.busy || p.selectionCount < min}
              title={t(title)}
            >
              <i className={`mdi ${icon}`} />
            </button>
          ))}
        </div>
      )}

      <div className="btn-group">
        <ToggleButton active={p.snap} onClick={p.onToggleSnap} icon="mdi-grid" title={t('Snap to grid')} />
        <ToggleButton active={p.guides} onClick={p.onToggleGuides} icon="mdi-ruler-square" title={t('Alignment guides: snap to other nodes while dragging')} />
        <ToggleButton active={p.minimap} onClick={p.onToggleMinimap} icon="mdi-map-outline" title={t('Minimap')} />
        <ToggleButton active={p.showRunsOn} onClick={p.onToggleRunsOn} icon="mdi-link-variant" title={t('Show "runs on" edges')} />
        <ToggleButton active={p.showCables} onClick={p.onToggleCables} icon="mdi-ethernet-cable" title={t('Show cables and WLAN (physical layer)')} />
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={p.onFitView} title={t('Fit view')}>
          <i className="mdi mdi-fit-to-screen-outline" />
        </button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={p.onReload} disabled={p.busy} title={t('Reload from NetBox')}>
          <i className="mdi mdi-refresh" />
        </button>
      </div>

      <div className="btn-group">
        <Menu icon="mdi-file-outline" label={t('File')} disabled={p.busy}>
          <h6 className="dropdown-header">{t('Export')}</h6>
          <MenuItem icon="mdi-file-image-outline" text="PNG" onClick={() => p.onExport('png')} />
          <MenuItem icon="mdi-svg" text="SVG" onClick={() => p.onExport('svg')} />
          <MenuItem icon="mdi-file-pdf-box" text={t('PDF (A4)')} onClick={p.onExportPdf} />
          <MenuItem icon="mdi-draw" text={t('Excalidraw scene')} onClick={p.onExportExcalidraw} />
          <MenuItem icon="mdi-sitemap-outline" text="draw.io" onClick={p.onExportDrawio} />
          <a className="dropdown-item" href={p.exportYamlUrl} download title={t('Export as YAML text: edit it and import it again')}>
            <i className="mdi mdi-code-braces me-1" /> YAML
          </a>
          {layoutEditable && (
            <>
              <div className="dropdown-divider" />
              <MenuItem icon="mdi-file-import-outline" text={t('Import YAML…')} onClick={p.onImportYaml} />
            </>
          )}
          {p.onToggleFooter && (
            <>
              <div className="dropdown-divider" />
              <MenuItem
                icon={p.footerOn ? 'mdi-checkbox-marked-outline' : 'mdi-checkbox-blank-outline'}
                text={t('Footer (title block)')}
                onClick={p.onToggleFooter}
              />
            </>
          )}
        </Menu>
        {p.onSaveRevision && (
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={p.onSaveRevision} disabled={p.busy}
            title={t('Save the drawing as its next revision (listed on the canvas page, can be restored)')}>
            <i className="mdi mdi-source-commit" /> {t('Save revision')}
          </button>
        )}
      </div>

      <CanvasSearch objects={p.searchObjects} onPick={p.onSearchPick} />

      <button type="button" className={`btn btn-sm ${p.connectionsOpen ? 'btn-secondary' : 'btn-outline-secondary'}`}
        onClick={p.onToggleConnections} aria-pressed={p.connectionsOpen}
        title={t('List of all connections: filter, select, change several at once')}>
        <i className="mdi mdi-transit-connection-variant" /> {t('Connections')}
      </button>

      <button type="button" className={`btn btn-sm ${p.analysisOpen ? 'btn-secondary' : 'btn-outline-secondary'}`}
        onClick={p.onToggleAnalysis} aria-pressed={p.analysisOpen}
        title={t('Failure report, single points of failure and data check')}>
        <i className="mdi mdi-chart-timeline-variant-shimmer" /> {t('Analysis')}
      </button>

      {p.impactName && (
        <span className="nsc-impact-chip">
          <i className="mdi mdi-lightning-bolt" /> {t('Impact: failure of')}{' '}
          <button type="button" className="btn btn-link btn-sm p-0 fw-bold text-reset text-truncate nsc-impact-names"
            title={t('Show the failure report')} onClick={p.onOpenImpact}>{p.impactName}</button>
          <button type="button" className="btn-close btn-close-sm" aria-label={t('End impact analysis')} onClick={p.onClearImpact} />
        </span>
      )}

      <div className="ms-auto d-flex align-items-center gap-2">
        {p.canEditLayout && !p.readOnly && (
          <>
            <div className="btn-group btn-group-sm" role="group" aria-label={t('Undo')}>
              <button type="button" className="btn btn-outline-secondary" disabled={!p.canUndo} onClick={p.onUndo} title={t('Undo (Ctrl+Z)')} aria-label={t('Undo')}>
                <i className="mdi mdi-undo" />
              </button>
              <button type="button" className="btn btn-outline-secondary" disabled={!p.canRedo} onClick={p.onRedo} title={t('Redo (Ctrl+Shift+Z)')} aria-label={t('Redo')}>
                <i className="mdi mdi-redo" />
              </button>
            </div>
            <span className={`small ${save.cls}`}>
              <i className={`mdi ${save.icon}`} /> {t(save.text)}
            </span>
            <div className="form-check form-switch mb-0" title={t('Save layout automatically')}>
              <input className="form-check-input" type="checkbox" id="nsc-autosave" checked={p.autosave} onChange={p.onToggleAutosave} />
              <label className="form-check-label small" htmlFor="nsc-autosave">Autosave</label>
            </div>
            {!p.autosave && (
              <button type="button" className="btn btn-sm btn-primary" disabled={p.saveState === 'saved' || p.saveState === 'saving'} onClick={p.onSave}>
                <i className="mdi mdi-content-save-outline" /> {t('Save')}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
