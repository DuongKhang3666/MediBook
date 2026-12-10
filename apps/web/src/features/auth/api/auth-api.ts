import type {
  AcceptInviteInput,
  AuthResponse,
  AuthUser,
  GoogleLoginInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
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
  verifyEmail: (token: string) =>
    apiFetch<void>('/auth/verify-email', { method: 'POST', body: { token } }),
  resendVerification: () => apiFetch<void>('/auth/verify-email/resend', { method: 'POST' }),
  forgotPassword: (email: string) =>
    apiFetch<void>('/auth/forgot-password', { method: 'POST', body: { email } }),
  resetPassword: (input: ResetPasswordInput) =>
    apiFetch<void>('/auth/reset-password', { method: 'POST', body: input }),
  acceptInvite: (input: AcceptInviteInput) =>
    apiFetch<void>('/auth/accept-invite', { method: 'POST', body: input }),
};
