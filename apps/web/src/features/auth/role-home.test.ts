import { describe, expect, it } from 'vitest';
import { ROLE_HOME, safeNextPath } from './role-home';

describe('safeNextPath', () => {
  it('accepts same-origin relative paths', () => {
    expect(safeNextPath('/me/appointments?tab=1')).toBe('/me/appointments?tab=1');
  });

  it.each([
    null,
    '',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/%09/evil.example'.replace('%09', '\t'),
    'me',
  ])('rejects %s', (value) => {
    expect(safeNextPath(value)).toBeNull();
  });

  it('has a home for every role', () => {
    expect(ROLE_HOME).toEqual({ PATIENT: '/me/profile', DOCTOR: '/doctor', ADMIN: '/admin' });
  });
});
