import type { ApiErrorBody, AuthResponse, ErrorCode } from '@medibook/shared';
import { syncFromDateHeader } from './server-clock';

/**
 * Fetch wrapper for `/api/v1` (same origin via Next.js rewrites, SYSTEM_DESIGN 10.2).
 * The access token lives only in this module's memory; the refresh token is an httpOnly
 * cookie scoped to `/api/v1/auth`. A 401 triggers one shared refresh (single-flight)
 * and a single retry of the original request.
 */

const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<AuthResponse | null> | null = null;
const sessionExpiredListeners = new Set<() => void>();

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** Called when a refresh fails mid-session (expired, revoked or reused refresh token). */
export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

/**
 * Resolves `null` when the server rejected the refresh cookie, throws ApiError(NETWORK_ERROR)
 * when the server could not be reached.
 *
 * Exchanges the refresh cookie for a new access token. Concurrent callers share one request;
 * across tabs a Web Lock serialises refreshes so two tabs never present the same rotated
 * token (which the API would treat as reuse and revoke the whole session).
 */
export function refreshSession(): Promise<AuthResponse | null> {
  refreshInFlight ??= withCrossTabLock(doRefresh).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function doRefresh(): Promise<AuthResponse | null> {
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      accessToken = null;
      return null;
    }
    const body = (await res.json()) as { data: AuthResponse };
    accessToken = body.data.accessToken;
    return body.data;
  } catch {
    // Network error: the session may still be valid, so do not report it as expired.
    throw new ApiError(0, 'NETWORK_ERROR', 'Network error');
  }
}

function withCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    // The DOM typings model the callback result as T, but the lock resolves with the awaited value.
    return navigator.locks.request('medibook-auth-refresh', fn) as unknown as Promise<T>;
  }
  return fn();
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

/** Auth endpoints that create or end sessions never trigger a refresh-and-retry. */
const AUTHENTICATED_AUTH_PATHS = new Set(['/auth/verify-email/resend']);
function isSessionEndpoint(path: string): boolean {
  return path.startsWith('/auth/') && !AUTHENTICATED_AUTH_PATHS.has(path);
}

/** Calls `/api/v1{path}` and returns the `data` field of the response envelope. */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return (await apiFetchEnvelope<{ data: T }>(path, options)).data;
}

/** Like apiFetch, but returns the whole envelope (`{ data, meta }` for paginated lists). */
export async function apiFetchEnvelope<E extends { data: unknown }>(
  path: string,
  options: RequestOptions = {},
): Promise<E> {
  let res = await send(path, options);
  syncFromDateHeader(res.headers.get('date'));
  if (res.status === 401 && accessToken !== null && !isSessionEndpoint(path)) {
    const session = await refreshSession();
    if (!session) {
      sessionExpiredListeners.forEach((listener) => listener());
    } else {
      res = await send(path, options);
    }
  }
  return parse<E>(res);
}

async function send(path: string, { method = 'GET', body, signal }: RequestOptions) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  try {
    return await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'Network error');
  }
}

async function parse<E>(res: Response): Promise<E> {
  if (res.status === 204) return { data: undefined } as E;
  const text = await res.text();
  const json: unknown = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const error = (json as Partial<ApiErrorBody> | undefined)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? 'INTERNAL_ERROR',
      error?.message ?? res.statusText,
      error?.details,
    );
  }
  return json as E;
}
