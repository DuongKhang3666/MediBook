import { Role } from '@medibook/shared';

export const ROLE_HOME: Record<Role, string> = {
  [Role.PATIENT]: '/me/profile',
  [Role.DOCTOR]: '/doctor',
  [Role.ADMIN]: '/admin',
};

export const ROLE_LABEL: Record<Role, string> = {
  [Role.PATIENT]: 'Bệnh nhân',
  [Role.DOCTOR]: 'Bác sĩ',
  [Role.ADMIN]: 'Quản trị viên',
};

export const NOTIFICATIONS_PATH: Record<Role, string> = {
  [Role.PATIENT]: '/me/notifications',
  [Role.DOCTOR]: '/doctor/notifications',
  [Role.ADMIN]: '/admin/notifications',
};

const PROBE_ORIGIN = 'http://next.invalid';

/**
 * Only same-origin relative paths are accepted as `?next=` targets (no open redirect).
 * Parsed with the WHATWG URL parser, which strips tabs/newlines exactly like the router
 * would, so tricks such as "/\t/evil.com" or "/\\evil.com" resolve off-origin and are rejected.
 */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith('/')) return null;
  let url: URL;
  try {
    url = new URL(next, PROBE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PROBE_ORIGIN) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}
