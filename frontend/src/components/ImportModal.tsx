import { useState, type ChangeEvent } from 'react';
import { ApiError } from '../api';
import { useEditor } from '../context';
import { t } from '../i18n';
import { Modal } from './Modal';

export interface ImportSummary {
  groups: { added: number; changed: number; removed: number };
  nodes: { added: number; changed: number; removed: number };
  notes: { added: number; removed: number };
  connections: { added: number; changed: number; unchanged: number };
  dry_run: boolean;
}

interface Props {
  onClose: () => void;
  onImported: (summary: ImportSummary) => void;
}

/** Import a YAML export into this canvas: check first (dry run), then apply. */
export function ImportModal({ onClose, onImported }: Props) {
  const { api } = useEditor();
  const [text, setText] = useState('');
  const [checked, setChecked] = useState<{ text: string; summary: ImportSummary } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const summary = await api.importYaml(text, dryRun);
      if (dryRun) setChecked({ text, summary });
      else onImported(summary);
    } catch (e) {
      setChecked(null);
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void file.text().then((content) => {
      setText(content);
      setChecked(null);
    });
  };

  const summary = checked?.text === text ? checked.summary : null;
  const rows: Array<[string, string]> = summary ? [
    [t('Groups'), t('{added} added, {changed} changed, {removed} removed', summary.groups)],
    [t('Nodes'), t('{added} added, {changed} changed, {removed} removed', summary.nodes)],
    [t('Notes'), t('{added} added, {removed} removed', summary.notes)],
    [t('Connections'), t('{added} added, {changed} changed, {unchanged} unchanged', summary.connections)],
  ] : [];

  return (
    <Modal
      title={t('Import canvas')}
      icon="mdi-file-import-outline"
      subtitle={t('Paste or load a YAML export. The layout of this canvas is replaced by the file; connections in the file are created or updated, others are kept. Check first to see what would change.')}
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="button" className="btn btn-outline-primary" disabled={!text.trim() || busy} onClick={() => void run(true)}>
            <i className="mdi mdi-magnify" /> {t('Check')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!summary || busy} onClick={() => void run(false)}>
            <i className="mdi mdi-check" /> {busy ? t('Saving…') : t('Import')}
          </button>
        </>
      )}
    >
      <input type="file" className="form-control mb-2" accept=".yaml,.yml,.json,text/yaml" onChange={onFile} />
      <textarea
        className="form-control font-monospace"
        rows={16}
        spellCheck={false}
        placeholder="netbox_canvas: 1&#10;nodes:&#10;  - vm: ucce15pg1a&#10;    x: 0&#10;    y: 0"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {summary && (
        <table className="table table-sm mt-3 mb-0">
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}><th scope="row" className="w-25">{label}</th><td>{value}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {error && <div className="alert alert-danger mt-3 mb-0" style={{ whiteSpace: 'pre-wrap' }}>{error}</div>}
    </Modal>
  );
}
