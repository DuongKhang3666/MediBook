import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch, getAccessToken, onSessionExpired, setAccessToken } from './api-client';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const session = (token: string) => ({
  data: { accessToken: token, expiresIn: 900, user: { id: 'u1', role: 'PATIENT' } },
});

describe('apiFetch', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    setAccessToken('old');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
  });

  it('sends the bearer token and unwraps data', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { data: { ok: true } }));
    await expect(apiFetch('/users/me')).resolves.toEqual({ ok: true });
    const init = fetchMock.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer old');
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/users/me');
  });

  it('refreshes once for concurrent 401s and retries each request', async () => {
    let refreshCalls = 0;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 10));
        return json(200, session('new'));
      }
      const auth = (init?.headers as Record<string, string>).Authorization;
      return auth === 'Bearer new'
        ? json(200, { data: url })
        : json(401, { error: { code: 'UNAUTHORIZED' } });
    });

    const results = await Promise.all([apiFetch('/a'), apiFetch('/b'), apiFetch('/c')]);
    expect(results).toEqual(['/api/v1/a', '/api/v1/b', '/api/v1/c']);
    expect(refreshCalls).toBe(1);
    expect(getAccessToken()).toBe('new');
  });

  it('signals session expiry when the refresh fails', async () => {
    const expired = vi.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith('/auth/refresh')
        ? json(401, { error: { code: 'REFRESH_TOKEN_REUSED' } })
        : json(401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }),
    );

    await expect(apiFetch('/users/me')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
    off();
  });

  it('does not end the session when the refresh hits a network error', async () => {
    const expired = vi.fn();
    const off = onSessionExpired(expired);
    fetchMock.mockImplementation(async (input) => {
      if (String(input).endsWith('/auth/refresh')) throw new TypeError('Failed to fetch');
      return json(401, { error: { code: 'UNAUTHORIZED' } });
    });
    await expect(apiFetch('/users/me')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(expired).not.toHaveBeenCalled();
    expect(getAccessToken()).toBe('old');
    off();
  });

  it('does not try to refresh on auth endpoints', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'INVALID_CREDENTIALS' } }));
    const err = await apiFetch('/auth/login', { method: 'POST', body: {} }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('INVALID_CREDENTIALS');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps fetch failures to NETWORK_ERROR', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(apiFetch('/users/me')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});
