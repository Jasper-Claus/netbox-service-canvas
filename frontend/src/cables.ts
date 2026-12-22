/**
 * NetBox cables in the editor without UI: port lists, swapping the port at one end of a cable, building new cables.
 * Pure functions; the cable panel and the connect dialog only call the API with what these return.
 */
import type { CablePortEnd } from './types';

export type PortType = CablePortEnd['type'];

/** NetBox REST list endpoints of the port types a cable can end on. */
export const PORT_ENDPOINTS: Record<PortType, string> = {
  'dcim.interface': 'dcim/interfaces/',
  'dcim.frontport': 'dcim/front-ports/',
  'dcim.rearport': 'dcim/rear-ports/',
};

/** A port as returned by the NetBox API (only the fields the editor uses). */
export interface PortRecord {
  id: number;
  name: string;
  cable: { id: number } | null;
  mgmt_only?: boolean;
  type?: { value: string; label: string } | null;
}

export interface Termination {
  object_type: string;
  object_id: number;
}

/** A cable as returned by the NetBox API (only the fields the editor uses). */
export interface CableRecord {
  id: number;
  display?: string;
  label: string;
  type: string | { value: string; label: string } | null;
  status: string | { value: string; label: string } | null;
  color: string;
  length: number | null;
  length_unit: string | { value: string; label: string } | null;
  a_terminations: Termination[];
  b_terminations: Termination[];
  url?: string;
  /** The cable's page in NetBox (REST API, NetBox 4.1+). */
  display_url?: string;
}

/** Value of a NetBox choice field, which the API returns as {value, label} (or as plain value in writes). */
export function choiceValue(field: string | { value: string } | null | undefined): string {
  if (!field) return '';
  return typeof field === 'string' ? field : field.value ?? '';
}

export interface PortOption {
  id: number;
  name: string;
  /** Already has a cable (other than the one being edited): cannot be chosen. */
  taken: boolean;
}

/** Ports of a device for a select: natural name order, ports with another cable marked as taken. */
export function portOptions(ports: PortRecord[], currentCable: number | null): PortOption[] {
  return [...ports]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    .map((p) => ({ id: p.id, name: p.name, taken: !!p.cable && p.cable.id !== currentCable }));
}

/**
 * PATCH payload that moves the cable end at `from` to port `to` (same device side), keeping the other terminations of
 * that side and the far side as they are; or the reason why not (English source strings for t()).
 */
export function swapPort(
  cable: CableRecord, from: { type: PortType; id: number }, to: { type: PortType; id: number; taken?: boolean },
): { data: Partial<Record<'a_terminations' | 'b_terminations', Termination[]>> } | { error: string } {
  if (from.type === to.type && from.id === to.id) return { error: 'This port is already in use by this cable.' };
  if (to.taken) return { error: 'The port already has another cable. Remove or move that cable first.' };
  const matches = (t: Termination) => t.object_type === from.type && t.object_id === from.id;
  for (const side of ['a_terminations', 'b_terminations'] as const) {
    const list = cable[side] ?? [];
    if (!list.some(matches)) continue;
    return {
      data: {
        [side]: list.map((t) => (matches(t) ? { object_type: to.type, object_id: to.id } : { object_type: t.object_type, object_id: t.object_id })),
      },
    };
  }
  return { error: 'The cable does not end at this port any more. Reload the canvas.' };
}

export interface NewCable {
  a: { type: PortType; id: number } | null;
  b: { type: PortType; id: number } | null;
  label?: string;
  type?: string;
  status?: string;
  color?: string;
  length?: string;
  length_unit?: string;
}

/** POST payload of a new cable between two ports, or the reason why not. */
export function newCablePayload(c: NewCable): { data: Record<string, unknown> } | { error: string } {
  if (!c.a || !c.b) return { error: 'Choose a port at both ends.' };
  if (c.a.type === c.b.type && c.a.id === c.b.id) return { error: 'A cable needs two different ports.' };
  const color = (c.color ?? '').replace(/^#/, '').toLowerCase();
  if (color && !/^[0-9a-f]{6}$/.test(color)) return { error: 'The colour must be a hex value like ff0000.' };
  const length = (c.length ?? '').trim().replace(',', '.');
  if (length && !(Number(length) > 0)) return { error: 'The length must be a positive number.' };
  const data: Record<string, unknown> = {
    a_terminations: [{ object_type: c.a.type, object_id: c.a.id }],
    b_terminations: [{ object_type: c.b.type, object_id: c.b.id }],
    status: c.status || 'connected',
  };
  if (c.label?.trim()) data.label = c.label.trim();
  if (c.type) data.type = c.type;
  if (color) data.color = color;
  if (length) {
    data.length = Number(length);
    data.length_unit = c.length_unit || 'm';
  }
  return { data };
}

/** A wireless link as returned by the NetBox API (only the fields the editor uses). */
export interface WirelessRecord {
  id: number;
  ssid: string;
  status: string | { value: string; label: string } | null;
  interface_a: { id: number; name: string };
  interface_b: { id: number; name: string };
  display_url?: string;
}

/** Longest SSID NetBox (and IEEE 802.11) allows. */
export const SSID_MAX = 32;

/** NetBox interface types of radios (dcim.constants.WIRELESS_IFACE_TYPES): they take wireless links, never cables. */
export function isWirelessPort(port: PortRecord): boolean {
  return /^(ieee802\.1[15]|other-wireless$|gsm$|cdma$|lte$|[45]g$)/.test(port.type?.value ?? '');
}

export interface NewWireless {
  a: number | null;
  b: number | null;
  ssid?: string;
  status?: string;
}

/** POST payload of a new wireless link between two radio interfaces, or the reason why not. */
export function newWirelessPayload(w: NewWireless): { data: Record<string, unknown> } | { error: string } {
  if (!w.a || !w.b) return { error: 'Choose a WLAN interface at both ends.' };
  return { data: { interface_a: w.a, interface_b: w.b, ssid: (w.ssid ?? '').trim(), status: w.status || 'connected' } };
}

/** Text of the port names at one end of a link: the first name, "+n" for more. */
export function endLabel(names: string[]): string {
  const unique = [...new Set(names.filter(Boolean))];
  if (!unique.length) return '';
  return unique.length > 1 ? `${unique[0]} +${unique.length - 1}` : unique[0];
}

/** Common NetBox cable types for the select (the current value is added when it is not in the list). */
export const CABLE_TYPES: Array<[string, string]> = [
  ['', '—'],
  ['cat5e', 'CAT5e'],
  ['cat6', 'CAT6'],
  ['cat6a', 'CAT6a'],
  ['cat7', 'CAT7'],
  ['cat8', 'CAT8'],
  ['dac-passive', 'Direct Attach Copper (Passive)'],
  ['dac-active', 'Direct Attach Copper (Active)'],
  ['mmf-om3', 'Multimode Fiber (OM3)'],
  ['mmf-om4', 'Multimode Fiber (OM4)'],
  ['smf-os2', 'Singlemode Fiber (OS2)'],
  ['aoc', 'Active Optical Cabling (AOC)'],
  ['coaxial', 'Coaxial'],
  ['power', 'Power'],
];

export const CABLE_STATUSES: Array<[string, string]> = [
  ['connected', 'Connected'],
  ['planned', 'Planned'],
  ['decommissioning', 'Decommissioning'],
];

export const LENGTH_UNITS: Array<[string, string]> = [['m', 'm'], ['cm', 'cm'], ['km', 'km'], ['ft', 'ft'], ['in', 'in']];
