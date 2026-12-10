import { render, screen } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LoginForm } from './login-form';

const login = vi.fn();
vi.mock('../auth-provider', () => ({ useAuth: () => ({ login, loginWithGoogle: vi.fn() }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe('LoginForm', () => {
  it('shows shared-schema validation errors without calling the API', async () => {
    const user = userEventLib.setup();
    render(<LoginForm />);
    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Email không hợp lệ')).toBeInTheDocument();
    expect(screen.getByText('Vui lòng nhập mật khẩu')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });
});
