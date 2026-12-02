import { t } from '../i18n';
import { safeHref } from '../util';
import type { ObjectDescriptor } from '../types';
import { nodeIcon, nodeTypeLabel } from './ObjectNode';

interface Props {
  desc: ObjectDescriptor;
  /** Editor URL of the canvas shown in the preview. */
  editorUrl: string;
  onClose: () => void;
}

/** What a click on a node shows in the read-only preview: the object and where to go from here. */
export function PreviewCard({ desc, editorUrl, onClose }: Props) {
  const isLink = desc.type === 'canvas';
  const detail = desc.primary_ip || desc.subtitle;
  return (
    <div className="nsc-preview-card card shadow-sm" role="dialog" aria-label={desc.name}>
      <div className="card-body p-2">
        <div className="d-flex align-items-start gap-2">
          <i className={`mdi ${nodeIcon(desc)} fs-3`} />
          <div className="nsc-preview-card-text">
            <div className="small text-muted text-uppercase">{nodeTypeLabel(desc)}</div>
            <div className="fw-bold nsc-preview-card-name" title={desc.name}>{desc.name}</div>
            {detail && <div className="small text-muted nsc-preview-card-detail" title={detail}>{detail}</div>}
          </div>
          <button type="button" className="btn-close" aria-label={t('Close')} onClick={onClose} />
        </div>
        <div className="d-flex flex-wrap gap-1 mt-2">
          {isLink ? (
            <>
              <a className="btn btn-sm btn-primary" href={safeHref(desc.url)}>
                <i className="mdi mdi-open-in-app" /> {t('Open canvas')}
              </a>
              {desc.canvas_link && (
                <a className="btn btn-sm btn-outline-secondary" href={safeHref(desc.canvas_link.detail_url)}>
                  <i className="mdi mdi-information-outline" /> {t('Canvas details')}
                </a>
              )}
            </>
          ) : (
            <>
              <a className="btn btn-sm btn-primary" href={safeHref(desc.url)}>
                <i className="mdi mdi-open-in-new" /> {t('View in NetBox')}
              </a>
              <a className="btn btn-sm btn-outline-secondary" href={safeHref(`${editorUrl}?focus=${encodeURIComponent(desc.key)}`)}>
                <i className="mdi mdi-crosshairs-gps" /> {t('Show in editor')}
              </a>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
