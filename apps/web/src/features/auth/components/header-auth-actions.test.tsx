import type { AuthUser } from '@medibook/shared';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test-utils';
import { HeaderAuthActions } from './header-auth-actions';

const auth = vi.hoisted(() => ({
  status: 'loading' as 'loading' | 'authenticated' | 'unauthenticated',
  user: null as AuthUser | null,
}));
vi.mock('@/features/auth/auth-provider', () => ({ useAuth: () => auth }));
vi.mock('@/features/notifications/components/notification-bell', () => ({
  NotificationBell: ({ href }: { href: string }) => <a href={href}>Thông báo</a>,
}));

describe('HeaderAuthActions', () => {
  beforeEach(() => {
    auth.status = 'loading';
    auth.user = null;
  });

  it('shows nothing interactive while the session is being restored', () => {
    renderWithQuery(<HeaderAuthActions />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('offers sign-in and sign-up to guests', () => {
    auth.status = 'unauthenticated';
    renderWithQuery(<HeaderAuthActions />);
    expect(screen.getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Đăng ký' })).toHaveAttribute('href', '/register');
  });

  it('links a signed-in doctor to their area and notifications', () => {
    auth.status = 'authenticated';
    auth.user = { id: 'u1', fullName: 'Trần Bình', role: 'DOCTOR', avatarUrl: null } as AuthUser;
    renderWithQuery(<HeaderAuthActions />);
    expect(screen.queryByRole('link', { name: 'Đăng nhập' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Trần Bình/ })).toHaveAttribute('href', '/doctor');
    expect(screen.getByRole('link', { name: 'Thông báo' })).toHaveAttribute(
      'href',
      '/doctor/notifications',
    );
  });
});
