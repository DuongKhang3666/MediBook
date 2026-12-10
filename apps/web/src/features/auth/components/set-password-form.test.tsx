import { render, screen, waitFor } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SetPasswordForm } from './set-password-form';

const TOKEN = 'a'.repeat(43);
let params = new URLSearchParams();
const api = vi.hoisted(() => ({ resetPassword: vi.fn(), acceptInvite: vi.fn() }));
vi.mock('../api/auth-api', () => ({ authApi: api }));
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));

describe('SetPasswordForm', () => {
  beforeEach(() => {
    params = new URLSearchParams({ token: TOKEN });
    api.resetPassword.mockReset().mockResolvedValue(undefined);
    api.acceptInvite.mockReset().mockResolvedValue(undefined);
  });

  it('shows an invalid-link message without a token', () => {
    params = new URLSearchParams();
    render(<SetPasswordForm mode="reset" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Liên kết không hợp lệ hoặc đã hết hạn');
  });

  it('requires matching passwords before calling the API', async () => {
    const user = userEventLib.setup();
    render(<SetPasswordForm mode="reset" />);
    await user.type(screen.getByLabelText('Mật khẩu mới'), 'Secret@123');
    await user.type(screen.getByLabelText('Nhập lại mật khẩu'), 'Secret@124');
    await user.click(screen.getByRole('button', { name: 'Đặt lại mật khẩu' }));
    expect(await screen.findByText('Mật khẩu nhập lại không khớp')).toBeInTheDocument();
    expect(api.resetPassword).not.toHaveBeenCalled();
  });

  it('accept-invite submits the token and confirms', async () => {
    const user = userEventLib.setup();
    render(<SetPasswordForm mode="invite" />);
    await user.type(screen.getByLabelText('Mật khẩu mới'), 'Doctor@123');
    await user.type(screen.getByLabelText('Nhập lại mật khẩu'), 'Doctor@123');
    await user.click(screen.getByRole('button', { name: 'Tạo mật khẩu' }));
    await waitFor(() =>
      expect(api.acceptInvite).toHaveBeenCalledWith({ token: TOKEN, password: 'Doctor@123' }),
    );
    expect(await screen.findByText(/Tài khoản bác sĩ đã sẵn sàng/)).toBeInTheDocument();
  });
});
