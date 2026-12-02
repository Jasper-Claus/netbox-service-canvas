import { describe, expect, it } from 'vitest';
import { t } from './i18n';

describe('t', () => {
  it('returns the text and fills in placeholders', () => {
    expect(t('Remove')).toBe('Remove');
    expect(t('{count} object(s) added.', { count: 3 })).toBe('3 object(s) added.');
    expect(t('{a} and {b}', { a: 'x' })).toBe('x and {b}');
  });
});
