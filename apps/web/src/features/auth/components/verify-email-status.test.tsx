import { render, screen } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PENDING_VERIFY_TOKEN_KEY, VerifyEmailStatus } from './verify-email-status';

const TOKEN = 'b'.repeat(43);
let params = new URLSearchParams({ token: TOKEN });
const api = vi.hoisted(() => ({ verifyEmail: vi.fn() }));
const auth = vi.hoisted(() => ({
  status: 'authenticated' as 'authenticated' | 'unauthenticated',
  user: null as null | { role: 'PATIENT'; email: string; emailVerified: boolean },
  markEmailVerified: vi.fn(),
}));
vi.mock('../api/auth-api', () => ({ authApi: api }));
vi.mock('../auth-provider', () => ({ useAuth: () => auth }));
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));

describe('VerifyEmailStatus', () => {
  beforeEach(() => {
    sessionStorage.clear();
    params = new URLSearchParams({ token: TOKEN });
    api.verifyEmail.mockReset().mockResolvedValue(undefined);
    auth.status = 'authenticated';
    auth.user = { role: 'PATIENT', email: 'a@medibook.local', emailVerified: false };
  });

  it('asks guests to sign in and keeps the token for after login', () => {
    auth.status = 'unauthenticated';
    auth.user = null;
    render(<VerifyEmailStatus />);
    expect(screen.getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute(
      'href',
      '/login?next=/verify-email',
    );
    expect(sessionStorage.getItem(PENDING_VERIFY_TOKEN_KEY)).toBe(TOKEN);
    expect(api.verifyEmail).not.toHaveBeenCalled();
  });

  it('never submits on load; verifies only after a click', async () => {
    const user = userEventLib.setup();
    render(<VerifyEmailStatus />);
    expect(api.verifyEmail).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Xác thực email' }));
    expect(api.verifyEmail).toHaveBeenCalledWith(TOKEN);
    expect(await screen.findByText(/đã được xác thực/)).toBeInTheDocument();
    expect(auth.markEmailVerified).toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_VERIFY_TOKEN_KEY)).toBeNull();
  });

  it('picks the token up from sessionStorage after the sign-in detour', async () => {
    params = new URLSearchParams();
    sessionStorage.setItem(PENDING_VERIFY_TOKEN_KEY, TOKEN);
    const user = userEventLib.setup();
    render(<VerifyEmailStatus />);
    await user.click(await screen.findByRole('button', { name: 'Xác thực email' }));
    expect(api.verifyEmail).toHaveBeenCalledWith(TOKEN);
  });
});
