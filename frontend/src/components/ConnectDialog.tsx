import { useMemo, useState } from 'react';
import { ApiError } from '../api';
import { DIRECTIONS, KINDS, STATUSES, guessProtocol } from '../choices';
import { existingBetween, suggestConnection } from '../smart';
import { useEditor } from '../context';
import { parseKey } from '../graph';
import type { Flow, ObjectDescriptor } from '../types';
import { Modal } from './Modal';
import { NewCableFields, NewWirelessFields } from './NewCableFields';
import { newCablePayload, newWirelessPayload, type NewCable, type NewWireless } from '../cables';
import { t } from '../i18n';

interface Props {
  source: ObjectDescriptor;
  target: ObjectDescriptor;
  onClose: () => void;
  /** Called after the change was written to NetBox; `connectionId` is set for new data flows. */
  onDone: (result: { connectionId?: number; message: string }) => void;
  /** Look up other objects (services of a target application). */
  describe?: (key: string) => ObjectDescriptor | null;
  /** Connections known to the canvas, to warn about duplicates. */
  flows?: Flow[];
}

type Mode = 'runs_on' | 'flow' | 'cable' | 'wireless';

/** Which of the two objects is the service and which the host, if a "runs on" relation is possible. */
export function runsOnPair(a: ObjectDescriptor, b: ObjectDescriptor): { service: ObjectDescriptor; host: ObjectDescriptor } | null {
  if (a.type === 'service' && b.type !== 'service') return { service: a, host: b };
  if (b.type === 'service' && a.type !== 'service') return { service: b, host: a };
  return null;
}

export function ConnectDialog({ source, target, onClose, onDone, describe, flows = [] }: Props) {
  const { api, perms, protocols } = useEditor();
  const pair = runsOnPair(source, target);
  const canRunsOn = !!pair && perms.change_service;
  const canFlow = perms.add_connection;
  // Two devices: a physical cable is the likely wish
  const twoDevices = source.type === 'device' && target.type === 'device';
  const canCable = !!perms.add_cable && twoDevices;
  const canWireless = !!perms.add_wirelesslink && twoDevices;
  const [mode, setMode] = useState<Mode>(canCable ? 'cable' : canFlow ? 'flow' : 'runs_on');
  const [cable, setCable] = useState<NewCable>({ a: null, b: null, status: 'connected', length_unit: 'm' });
  const [wireless, setWireless] = useState<NewWireless>({ a: null, b: null });

  const suggestion = useMemo(() => suggestConnection(source, target, describe), [source, target, describe]);
  const duplicates = useMemo(() => existingBetween(flows, source.key, target.key), [flows, source.key, target.key]);
  const [protocol, setProtocol] = useState(suggestion.protocol);
  const [port, setPort] = useState(suggestion.port ? String(suggestion.port) : '');
  const [direction, setDirection] = useState('uni');
  const [status, setStatus] = useState('active');
  const [kind, setKind] = useState<string>(suggestion.kind);
  const [dataDescription, setDataDescription] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const portNumber = port ? Number(port) : null;
  const portValid = portNumber === null || (Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === 'cable') {
        const payload = newCablePayload(cable);
        if ('error' in payload) {
          setError(t(payload.error));
          setBusy(false);
          return;
        }
        await api.createCable(payload.data);
        onDone({ message: t('Cable created.') });
      } else if (mode === 'wireless') {
        const payload = newWirelessPayload(wireless);
        if ('error' in payload) {
          setError(t(payload.error));
          setBusy(false);
          return;
        }
        await api.createWirelessLink(payload.data);
        onDone({ message: t('WLAN connection created.') });
      } else if (mode === 'runs_on' && pair) {
        const host = parseKey(pair.host.key)!;
        await api.setServiceParent(pair.service.id, host.label, host.id);
        onDone({ message: t('{service} now runs on {host}.', { service: pair.service.name, host: pair.host.name }) });
      } else {
        const s = parseKey(source.key)!;
        const tg = parseKey(target.key)!;
        const created = await api.createConnection({
          source_type: s.label,
          source_id: s.id,
          target_type: tg.label,
          target_id: tg.id,
          protocol,
          port: portNumber,
          direction,
          status,
          kind,
          data_description: dataDescription.trim(),
          description: description.trim(),
        });
        onDone({ connectionId: created.id, message: t('Connection created.') });
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
      setBusy(false);
    }
  };

  const parentChanges = pair && pair.service.service?.parent_key && pair.service.service.parent_key !== pair.host.key;

  return (
    <Modal
      title={t('Create connection')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || (mode === 'cable' ? !cable.a || !cable.b : mode === 'wireless' ? !wireless.a || !wireless.b : mode === 'flow' ? !canFlow || !portValid : !canRunsOn)}
            onClick={submit}
          >
            {busy ? t('Saving…') : t('Create')}
          </button>
        </>
      )}
    >
      <p className="mb-3">
        <strong>{source.name}</strong> <i className="mdi mdi-arrow-right" /> <strong>{target.name}</strong>
      </p>
      <div className="mb-3">
        {canCable && (
          <div className="form-check">
            <input className="form-check-input" type="radio" id="nsc-mode-cable" checked={mode === 'cable'} onChange={() => setMode('cable')} />
            <label className="form-check-label" htmlFor="nsc-mode-cable">
              {t('Cable')} <span className="text-muted">{t('creates a NetBox cable between two interfaces')}</span>
            </label>
          </div>
        )}
        {canWireless && (
          <div className="form-check">
            <input className="form-check-input" type="radio" id="nsc-mode-wireless" checked={mode === 'wireless'} onChange={() => setMode('wireless')} />
            <label className="form-check-label" htmlFor="nsc-mode-wireless">
              {t('WLAN')} <span className="text-muted">{t('creates a NetBox wireless link between two WLAN interfaces')}</span>
            </label>
          </div>
        )}
        <div className="form-check">
          <input
            className="form-check-input"
            type="radio"
            id="nsc-mode-flow"
            checked={mode === 'flow'}
            disabled={!canFlow}
            onChange={() => setMode('flow')}
          />
          <label className="form-check-label" htmlFor="nsc-mode-flow">
            {t('Data flow')} <span className="text-muted">{t('creates a service connection')}</span>
          </label>
        </div>
        <div className="form-check">
          <input
            className="form-check-input"
            type="radio"
            id="nsc-mode-runs-on"
            checked={mode === 'runs_on'}
            disabled={!canRunsOn}
            onChange={() => setMode('runs_on')}
          />
          <label className="form-check-label" htmlFor="nsc-mode-runs-on">
            {t('Runs on')} <span className="text-muted">{t('sets the parent of the service')}</span>
          </label>
          {!pair && <div className="form-text">{t('Only possible between a service and a device or VM.')}</div>}
        </div>
      </div>

      {mode === 'runs_on' && pair && (
        <div className={`alert ${parentChanges ? 'alert-warning' : 'alert-info'}`}>
          {parentChanges
            ? t('The service "{service}" currently runs on "{old}" and will be moved to "{host}".', { service: pair.service.name, old: pair.service.service?.parent_name ?? '', host: pair.host.name })
            : t('The service "{service}" will be assigned to "{host}".', { service: pair.service.name, host: pair.host.name })}
        </div>
      )}

      {mode === 'cable' && <NewCableFields source={source} target={target} value={cable} onChange={setCable} />}
      {mode === 'wireless' && <NewWirelessFields source={source} target={target} value={wireless} onChange={setWireless} />}

      {mode === 'flow' && (
        <>
          {duplicates.length > 0 && (
            <div className="alert alert-warning py-2 small">
              <i className="mdi mdi-alert-outline" />{' '}
              {t('There is already a connection between these two objects ({list}). A second one is only needed for a different port or direction.', {
                list: duplicates.map((f) => `${f.protocol_label}${f.port ? ` ${f.port}` : ''}${f.source === source.key ? ' →' : ' ←'}`).join(', '),
              })}
            </div>
          )}
          <div className="row mb-3">
            <div className="col-6">
              <label className="form-label" htmlFor="nsc-flow-protocol">{t('Protocol')}</label>
              <select id="nsc-flow-protocol" className="form-select" value={protocol} onChange={(e) => setProtocol(e.target.value)}>
                {protocols.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="col-6">
              <label className="form-label" htmlFor="nsc-flow-port">Port</label>
              <input
                id="nsc-flow-port"
                type="number"
                min={1}
                max={65535}
                className={`form-control${portValid ? '' : ' is-invalid'}`}
                value={port}
                onChange={(e) => setPort(e.target.value)}
              />
              {suggestion.ports.length > 1 && (
                <div className="nsc-port-suggestions">
                  {suggestion.ports.slice(0, 8).map((p) => (
                    <button key={p} type="button" className={`btn btn-sm ${String(p) === port ? 'btn-secondary' : 'btn-ghost-secondary'}`}
                      onClick={() => {
                        setPort(String(p));
                        setProtocol(kind === 'proxy' && guessProtocol(p, undefined) === 'tcp' ? 'http' : guessProtocol(p, target.service?.protocol));
                      }}>
                      {p}
                    </button>
                  ))}
                </div>
              )}
              {suggestion.port !== null && (
                <div className="form-text">{t('Taken from {target}.', { target: target.name })}</div>
              )}
            </div>
          </div>
          <div className="row mb-3">
            <div className="col-6">
              <label className="form-label" htmlFor="nsc-flow-direction">{t('Direction')}</label>
              <select id="nsc-flow-direction" className="form-select" value={direction} onChange={(e) => setDirection(e.target.value)}>
                {DIRECTIONS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
              </select>
            </div>
            <div className="col-6">
              <label className="form-label" htmlFor="nsc-flow-status">Status</label>
              <select id="nsc-flow-status" className="form-select" value={status} onChange={(e) => setStatus(e.target.value)}>
                {STATUSES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
              </select>
            </div>
          </div>
          <div className="mb-3">
            <label className="form-label" htmlFor="nsc-flow-kind">{t('Impact analysis')}</label>
            <select id="nsc-flow-kind" className="form-select" value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
            </select>
            {suggestion.proxyHint && (
              <div className="form-text text-primary">
                <i className="mdi mdi-lightbulb-on-outline" />{' '}
                {t('Suggested "proxy" because {name} looks like a reverse proxy or tunnel.', { name: suggestion.proxyHint })}
              </div>
            )}
            <div className="form-text">
              {kind === 'proxy'
                ? t('If {source} fails, {target} counts as unreachable.', { source: source.name, target: target.name })
                : t('If {target} fails, {source} is affected.', { source: source.name, target: target.name })}
            </div>
          </div>
          <div className="mb-3">
            <label className="form-label" htmlFor="nsc-flow-data">{t('Data')}</label>
            <input
              id="nsc-flow-data"
              className="form-control"
              placeholder={t('e.g. metrics, backups, logins')}
              maxLength={200}
              value={dataDescription}
              onChange={(e) => setDataDescription(e.target.value)}
            />
          </div>
          <div className="mb-3">
            <label className="form-label" htmlFor="nsc-flow-description">{t('Description')}</label>
            <input id="nsc-flow-description" className="form-control" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="form-text">{t('You can add intermediate stations (hops) afterwards in the edge panel.')}</div>
        </>
      )}
      {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}
    </Modal>
  );
}
