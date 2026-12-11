'use client';

import type { ReactNode } from 'react';
import { useAuth } from '@/features/auth/auth-provider';
import { AccountSection } from './account-section';
import { AvatarPicker } from './avatar-picker';
import { ChangePasswordForm } from './change-password-form';
import { ProfileForm } from './profile-form';

/** Account page shared by every role; patients add their health profile as `children`. */
export function AccountPage({ title, children }: { title: string; children?: ReactNode }) {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <AccountSection title="Ảnh đại diện">
        <AvatarPicker user={user} />
      </AccountSection>
      <AccountSection title="Thông tin cá nhân" description="Họ tên và số điện thoại liên hệ.">
        {/* Remount after a sign-in as someone else so defaults follow the user. */}
        <ProfileForm key={user.id} user={user} />
      </AccountSection>
      {children}
      <AccountSection
        title="Đổi mật khẩu"
        description="Sau khi đổi, mọi thiết bị khác sẽ bị đăng xuất."
      >
        <ChangePasswordForm user={user} />
      </AccountSection>
    </div>
  );
}
