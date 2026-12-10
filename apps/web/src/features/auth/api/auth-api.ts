import type {
  AuthResponse,
  AuthUser,
  GoogleLoginInput,
  LoginInput,
  RegisterInput,
} from '@medibook/shared';
import { apiFetch, setAccessToken } from '@/lib/api-client';

async function startSession(promise: Promise<AuthResponse>): Promise<AuthUser> {
  const res = await promise;
  setAccessToken(res.accessToken);
  return res.user;
}

export const authApi = {
  login: (input: LoginInput) =>
    startSession(apiFetch<AuthResponse>('/auth/login', { method: 'POST', body: input })),
  register: (input: RegisterInput) =>
    startSession(apiFetch<AuthResponse>('/auth/register', { method: 'POST', body: input })),
  google: (input: GoogleLoginInput) =>
    startSession(apiFetch<AuthResponse>('/auth/google', { method: 'POST', body: input })),
  logout: async () => {
    try {
      await apiFetch<void>('/auth/logout', { method: 'POST' });
    } finally {
      setAccessToken(null);
    }
  },
  me: () => apiFetch<AuthUser>('/users/me'),
};
