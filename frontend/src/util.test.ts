import { describe, expect, it } from 'vitest';
import { safeHref } from './util';

describe('safeHref', () => {
  it('keeps relative paths and http(s) links', () => {
    expect(safeHref('/dcim/devices/1/')).toBe('/dcim/devices/1/');
    expect(safeHref('https://netbox.example/ipam/')).toBe('https://netbox.example/ipam/');
  });

  it('drops other schemes and protocol-relative links', () => {
    expect(safeHref('javascript:alert(1)')).toBe('#');
    expect(safeHref('data:text/html,x')).toBe('#');
    expect(safeHref('//evil.example/')).toBe('#');
    expect(safeHref(undefined)).toBe('#');
  });
});
