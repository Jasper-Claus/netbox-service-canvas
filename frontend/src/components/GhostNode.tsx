import type { Node, NodeProps } from '@xyflow/react';
import { memo } from 'react';
import { t } from '../i18n';

export type GhostNodeData = { kind: 'ghost'; name: string; type: string };
export type GhostNodeType = Node<GhostNodeData, 'ghost'>;

/** Display only: an object that was on the canvas in the compared revision and is gone now, at its old place. */
function GhostNodeComponent({ data }: NodeProps<GhostNodeType>) {
  return (
    <div className="nsc-ghost" title={t('Removed since the compared revision')}>
      <i className="mdi mdi-minus-circle" /> <span className="nsc-node-name">{data.name}</span>
      <span className="nsc-node-type">{data.type}</span>
    </div>
  );
}

export const GhostNode = memo(GhostNodeComponent);
