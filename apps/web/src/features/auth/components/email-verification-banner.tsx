'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '../auth-provider';
import { authApi } from '../api/auth-api';
import { describeError } from './form-error';

/** Reminds signed-in users with an unverified email and lets them resend the link. */
export function EmailVerificationBanner() {
  const { user } = useAuth();
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  if (!user || user.emailVerified) return null;

  const resend = async () => {
    setState('sending');
    setError(null);
    try {
      await authApi.resendVerification();
      setState('sent');
    } catch (err) {
      setError(describeError(err));
      setState('idle');
    }
  };

  return (
    <div className="border-b border-amber-200 bg-amber-50">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-2.5 text-sm text-amber-900 sm:px-6">
        <p className="flex-1">
          Email <span className="font-medium">{user.email}</span> chưa được xác thực. Hãy mở liên
          kết trong email chúng tôi đã gửi.
        </p>
        <div aria-live="polite" className="flex items-center gap-3">
          {error ? <span className="text-red-700">{error}</span> : null}
          {state === 'sent' ? (
            <span>Đã gửi lại email xác thực.</span>
          ) : (
            <Button
              variant="secondary"
              loading={state === 'sending'}
              onClick={resend}
              className="py-1.5"
            >
              Gửi lại email
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
