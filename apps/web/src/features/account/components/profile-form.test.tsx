import type { AuthUser } from '@medibook/shared';
import { render, screen } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accountApi } from '../api';
import { ProfileForm } from './profile-form';

const updateUser = vi.fn();
vi.mock('@/features/auth/auth-provider', () => ({ useAuth: () => ({ updateUser }) }));
vi.mock('../api', () => ({ accountApi: { updateMe: vi.fn() } }));

const user: AuthUser = {
  id: 'u1',
  email: 'patient@example.com',
  fullName: 'Nguyễn Văn A',
  role: 'PATIENT',
  phone: '0912345678',
  avatarUrl: null,
  emailVerified: true,
};

describe('ProfileForm', () => {
  beforeEach(() => vi.clearAllMocks());

  it('validates with the shared schema before calling the API', async () => {
    const u = userEventLib.setup();
    render(<ProfileForm user={user} />);
    const phone = screen.getByLabelText('Số điện thoại');
    await u.clear(phone);
    await u.type(phone, '123');
    await u.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByText('Số điện thoại không hợp lệ')).toBeInTheDocument();
    expect(accountApi.updateMe).not.toHaveBeenCalled();
  });

  it('sends an emptied phone as null and updates the cached user', async () => {
    const next = { ...user, fullName: 'Nguyễn Văn B', phone: null };
    vi.mocked(accountApi.updateMe).mockResolvedValue(next);
    const u = userEventLib.setup();
    render(<ProfileForm user={user} />);
    const name = screen.getByLabelText('Họ và tên');
    await u.clear(name);
    await u.type(name, 'Nguyễn Văn B');
    await u.clear(screen.getByLabelText('Số điện thoại'));
    await u.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByText('Đã lưu thông tin tài khoản.')).toBeInTheDocument();
    expect(accountApi.updateMe).toHaveBeenCalledWith({ fullName: 'Nguyễn Văn B', phone: null });
    expect(updateUser).toHaveBeenCalledWith(next);
  });
});
