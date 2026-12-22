import { describe, expect, it } from 'vitest';
import { choiceValue, endLabel, isWirelessPort, newCablePayload, newWirelessPayload, portOptions, swapPort, type CableRecord } from './cables';

const cable: CableRecord = {
  id: 9,
  label: 'K-12',
  type: { value: 'cat6', label: 'CAT6' },
  status: { value: 'connected', label: 'Connected' },
  color: '',
  length: null,
  length_unit: null,
  a_terminations: [{ object_type: 'dcim.interface', object_id: 10 }],
  b_terminations: [{ object_type: 'dcim.interface', object_id: 20 }, { object_type: 'dcim.interface', object_id: 21 }],
};

describe('swapping the port of a cable end', () => {
  it('replaces the old port on its side and keeps everything else', () => {
    expect(swapPort(cable, { type: 'dcim.interface', id: 20 }, { type: 'dcim.interface', id: 25 })).toEqual({
      data: { b_terminations: [{ object_type: 'dcim.interface', object_id: 25 }, { object_type: 'dcim.interface', object_id: 21 }] },
    });
    expect(swapPort(cable, { type: 'dcim.interface', id: 10 }, { type: 'dcim.interface', id: 11 })).toEqual({
      data: { a_terminations: [{ object_type: 'dcim.interface', object_id: 11 }] },
    });
  });

  it('refuses a taken port, the same port and a port the cable no longer ends at', () => {
    expect(swapPort(cable, { type: 'dcim.interface', id: 10 }, { type: 'dcim.interface', id: 12, taken: true }))
      .toHaveProperty('error');
    expect(swapPort(cable, { type: 'dcim.interface', id: 10 }, { type: 'dcim.interface', id: 10 })).toHaveProperty('error');
    expect(swapPort(cable, { type: 'dcim.interface', id: 99 }, { type: 'dcim.interface', id: 12 }))
      .toEqual({ error: 'The cable does not end at this port any more. Reload the canvas.' });
    // same id, other port type: not the same termination
    expect(swapPort(cable, { type: 'dcim.frontport', id: 10 }, { type: 'dcim.frontport', id: 12 })).toHaveProperty('error');
  });
});

describe('port options', () => {
  it('sorts naturally and marks ports with another cable as taken', () => {
    const options = portOptions([
      { id: 3, name: 'port10', cable: null },
      { id: 1, name: 'port2', cable: { id: 9 } },
      { id: 2, name: 'port1', cable: { id: 4 } },
    ], 9);
    expect(options).toEqual([
      { id: 2, name: 'port1', taken: true },
      { id: 1, name: 'port2', taken: false },
      { id: 3, name: 'port10', taken: false },
    ]);
  });
});

describe('new cables', () => {
  const a = { type: 'dcim.interface' as const, id: 1 };
  const b = { type: 'dcim.interface' as const, id: 2 };

  it('builds the POST payload with optional fields', () => {
    expect(newCablePayload({ a, b, label: ' K1 ', type: 'cat6a', color: '#FF0000', length: '2,5', length_unit: 'm' })).toEqual({
      data: {
        a_terminations: [{ object_type: 'dcim.interface', object_id: 1 }],
        b_terminations: [{ object_type: 'dcim.interface', object_id: 2 }],
        status: 'connected', label: 'K1', type: 'cat6a', color: 'ff0000', length: 2.5, length_unit: 'm',
      },
    });
    expect(newCablePayload({ a, b, status: 'planned' })).toEqual({
      data: {
        a_terminations: [{ object_type: 'dcim.interface', object_id: 1 }],
        b_terminations: [{ object_type: 'dcim.interface', object_id: 2 }],
        status: 'planned',
      },
    });
  });

  it('refuses missing ends, one port twice, a bad colour or length', () => {
    expect(newCablePayload({ a, b: null })).toHaveProperty('error');
    expect(newCablePayload({ a, b: a })).toHaveProperty('error');
    expect(newCablePayload({ a, b, color: 'red' })).toHaveProperty('error');
    expect(newCablePayload({ a, b, length: '-3' })).toHaveProperty('error');
  });
});

describe('wireless links', () => {
  it('tells radio interfaces from ports that take a cable', () => {
    const port = (type: string) => ({ id: 1, name: 'x', cable: null, type: { value: type, label: type } });
    for (const type of ['ieee802.11a', 'ieee802.11ax', 'ieee802.11be', 'ieee802.15.1', 'other-wireless', 'lte', '4g', '5g']) {
      expect(isWirelessPort(port(type)), type).toBe(true);
    }
    for (const type of ['1000base-t', '5gbase-t', '4gfc-sfp', 'virtual', 'other']) {
      expect(isWirelessPort(port(type)), type).toBe(false);
    }
    expect(isWirelessPort({ id: 1, name: 'x', cable: null })).toBe(false);
  });

  it('builds the payload, or refuses a missing end', () => {
    expect(newWirelessPayload({ a: 1, b: 2, ssid: ' Home ' })).toEqual({
      data: { interface_a: 1, interface_b: 2, ssid: 'Home', status: 'connected' },
    });
    expect(newWirelessPayload({ a: 1, b: null })).toHaveProperty('error');
  });
});

describe('helpers', () => {
  it('reads choice fields in both forms', () => {
    expect(choiceValue({ value: 'cat6' })).toBe('cat6');
    expect(choiceValue('m')).toBe('m');
    expect(choiceValue(null)).toBe('');
  });

  it('labels the ends of a link with the first port and the number of further ones', () => {
    expect(endLabel(['eth0'])).toBe('eth0');
    expect(endLabel(['eth0', 'eth1', 'eth1'])).toBe('eth0 +1');
    expect(endLabel([])).toBe('');
  });
});
