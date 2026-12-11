'use client';

import { AVATAR_MIME_TYPES, type AuthUser } from '@medibook/shared';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/auth-provider';
import { describeError } from '@/features/auth/components/form-error';
import { Avatar } from '@/features/catalog/components/doctor-card';
import { AvatarFileError, accountApi } from '../api';

export function AvatarPicker({ user }: { user: AuthUser }) {
  const { updateUser } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: 'upload' | 'remove', action: () => Promise<AuthUser>) => {
    setBusy(kind);
    setError(null);
    try {
      updateUser(await action());
    } catch (err) {
      setError(err instanceof AvatarFileError ? err.message : describeError(err));
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-4">
      <Avatar name={user.fullName} url={user.avatarUrl} size={72} />
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            id="avatar-file"
            type="file"
            accept={AVATAR_MIME_TYPES.join(',')}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void run('upload', () => accountApi.uploadAvatar(file));
            }}
          />
          <Button
            type="button"
            variant="secondary"
            loading={busy === 'upload'}
            disabled={busy !== null}
            onClick={() => input.current?.click()}
          >
            {user.avatarUrl ? 'Đổi ảnh' : 'Tải ảnh lên'}
          </Button>
          {user.avatarUrl ? (
            <Button
              type="button"
              variant="secondary"
              loading={busy === 'remove'}
              disabled={busy !== null}
              onClick={() => void run('remove', accountApi.removeAvatar)}
            >
              Xoá ảnh
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-slate-500">JPG, PNG hoặc WebP, tối đa 2MB.</p>
        {error ? (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
