import { useMemo, useState } from 'react';
import { LINE_COLORS } from '../choices';
import { t } from '../i18n';
import { lineGroups, type LineGroup } from '../lineColors';
import type { EdgeStyles, Flow } from '../types';

export interface LegendNetwork {
  key: string;
  name: string;
  /** rrggbb */
  color: string;
  overlay: boolean;
}

interface Props {
  /** Connections whose both ends are on the canvas. */
  flows: Flow[];
  styles: EdgeStyles;
  /** Networks with a colour on this canvas. */
  networks: LegendNetwork[];
  /** Line colours can be changed (layout editable and saveable). */
  editable: boolean;
  /** Give every line of a group a colour ('' = status colour). */
  onRecolor: (flowIds: number[], color: string) => void;
  /** Open the connection list filtered to a group. */
  onShow: (group: LineGroup) => void;
  onSelectNetwork: (key: string) => void;
}

const colorName = (c: string) => LINE_COLORS.find(([v]) => v === c)?.[1];

/**
 * Colour legend in the bar below the canvas: one chip per coloured line group ("● HTTP 22") and per coloured network.
 * A chip (or "Line colours" for every group) opens a box to see the lines of a group or recolour all of them at once.
 */
export function LineLegend({ flows, styles, networks, editable, onRecolor, onShow, onSelectNetwork }: Props) {
  const groups = useMemo(() => lineGroups(flows, styles), [flows, styles]);
  // null = closed, '' = every group, otherwise the key of one group
  const [open, setOpen] = useState<string | null>(null);
  const coloured = groups.filter((g) => g.color);
  const shown = open === '' ? groups : groups.filter((g) => g.key === open);
  if (!groups.length && !networks.length) return null;

  return (
    <span className="nsc-line-legend">
      {coloured.map((g) => (
        <button key={g.key} type="button" className="nsc-legend-chip" title={t('Show or recolour these lines')}
          onClick={() => setOpen(open === g.key ? null : g.key)}>
          <span className="nsc-legend-line" style={{ borderTopColor: `#${g.color}` }} /> {g.label}
          <span className="badge bg-secondary-lt ms-1">{g.flowIds.length}</span>
        </button>
      ))}
      {networks.map((n) => (
        <button key={n.key} type="button" className="nsc-legend-chip" title={t('Show on the canvas')}
          onClick={() => onSelectNetwork(n.key)}>
          <span className={`nsc-legend-net${n.overlay ? ' overlay' : ''}`} style={{ borderColor: `#${n.color}` }} /> {n.name}
        </button>
      ))}
      {!!groups.length && (
        <button type="button" className="nsc-legend-chip" onClick={() => setOpen(open === '' ? null : '')}>
          <i className="mdi mdi-palette-outline" /> {t('Line colours')}
        </button>
      )}
      {open !== null && !!shown.length && (
        <div className="nsc-line-legend-box card shadow-sm" role="dialog" aria-label={t('Line colours')}>
          <div className="d-flex align-items-center mb-1">
            <strong className="me-auto">{t('Line colours')}</strong>
            <button type="button" className="btn-close" aria-label={t('Close')} onClick={() => setOpen(null)} />
          </div>
          {shown.map((g) => (
            <div key={g.key} className="nsc-line-legend-row">
              <div className="d-flex align-items-center gap-1">
                <span className="nsc-legend-line" style={g.color ? { borderTopColor: `#${g.color}` } : undefined} />
                <span className="fw-medium">{g.label}</span>
                <span className="text-muted">
                  {g.color ? (colorName(g.color) ? t(colorName(g.color)!) : `#${g.color}`) : t('Status colour')}
                  {' · '}{t('{count} lines', { count: g.flowIds.length })}
                </span>
                <button type="button" className="btn btn-sm btn-link p-0 ms-auto" onClick={() => onShow(g)}>
                  <i className="mdi mdi-format-list-bulleted" /> {t('Show')}
                </button>
              </div>
              {editable && (
                <div className="nsc-color-row" role="group" aria-label={t('Line color')}>
                  {LINE_COLORS.map(([c, name]) => (
                    <button key={c} type="button" className={`nsc-color-swatch${c === g.color ? ' active' : ''}`}
                      style={{ background: `#${c}` }} title={t(name)}
                      onClick={() => {
                        onRecolor(g.flowIds, c);
                        setOpen(open === '' ? '' : `${g.protocol}|${c}`);
                      }} />
                  ))}
                  {g.color && (
                    <button type="button" className="btn btn-sm btn-link p-0 ms-1" onClick={() => {
                      onRecolor(g.flowIds, '');
                      setOpen(open === '' ? '' : null);
                    }}>{t('Status colour')}</button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
