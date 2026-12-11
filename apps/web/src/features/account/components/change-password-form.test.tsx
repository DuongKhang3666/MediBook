import type { AuthUser } from '@medibook/shared';
import { render, screen } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-client';
import { accountApi } from '../api';
import { ChangePasswordForm } from './change-password-form';

const login = vi.fn();
const logout = vi.fn();
vi.mock('@/features/auth/auth-provider', () => ({ useAuth: () => ({ login, logout }) }));
vi.mock('../api', () => ({ accountApi: { changePassword: vi.fn() } }));

const user: AuthUser = {
  id: 'u1',
  email: 'doctor@example.com',
  fullName: 'BS A',
  role: 'DOCTOR',
  phone: null,
  avatarUrl: null,
  emailVerified: true,
};

async function fill(current: string, next: string, confirm: string) {
  const u = userEventLib.setup();
  await u.type(screen.getByLabelText('Mật khẩu hiện tại'), current);
  await u.type(screen.getByLabelText('Mật khẩu mới'), next);
  await u.type(screen.getByLabelText('Nhập lại mật khẩu mới'), confirm);
  await u.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
}

describe('ChangePasswordForm', () => {
  beforeEach(() => vi.clearAllMocks());

  it('checks the confirmation and the shared rules locally', async () => {
    render(<ChangePasswordForm user={user} />);
    await fill('OldPass@1', 'short', 'other');
    expect(await screen.findByText('Mật khẩu phải có ít nhất 8 ký tự')).toBeInTheDocument();
    expect(screen.getByText('Mật khẩu nhập lại không khớp')).toBeInTheDocument();
    expect(accountApi.changePassword).not.toHaveBeenCalled();
  });

  it('signs back in with the new password after the API ends every session', async () => {
    vi.mocked(accountApi.changePassword).mockResolvedValue(undefined);
    login.mockResolvedValue(user);
    render(<ChangePasswordForm user={user} />);
    await fill('OldPass@1', 'NewPass@123', 'NewPass@123');
    expect(await screen.findByText(/Đã đổi mật khẩu/)).toBeInTheDocument();
    expect(accountApi.changePassword).toHaveBeenCalledWith({
      currentPassword: 'OldPass@1',
      newPassword: 'NewPass@123',
    });
    expect(login).toHaveBeenCalledWith({ email: user.email, password: 'NewPass@123' });
    expect(logout).not.toHaveBeenCalled();
  });

  it('falls back to logging out when signing back in fails', async () => {
    vi.mocked(accountApi.changePassword).mockResolvedValue(undefined);
    login.mockRejectedValue(new Error('rate limited'));
    logout.mockResolvedValue(undefined);
    render(<ChangePasswordForm user={user} />);
    await fill('OldPass@1', 'NewPass@123', 'NewPass@123');
    await vi.waitFor(() => expect(logout).toHaveBeenCalled());
  });

  it('shows the API error for a wrong current password', async () => {
    vi.mocked(accountApi.changePassword).mockRejectedValue(
      new ApiError(400, 'INVALID_CREDENTIALS', 'bad'),
    );
    render(<ChangePasswordForm user={user} />);
    await fill('Wrong@123', 'NewPass@123', 'NewPass@123');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });
});
