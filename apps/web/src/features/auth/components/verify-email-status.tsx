'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '../auth-provider';
import { authApi } from '../api/auth-api';
import { useLinkToken } from '../hooks/use-link-token';
import { ROLE_HOME } from '../role-home';
import { describeError } from './form-error';

/** Keeps the token across the sign-in detour without putting it back in a URL. */
export const PENDING_VERIFY_TOKEN_KEY = 'mb_pending_verify_token';

type Result = { kind: 'success' } | { kind: 'error'; message: string } | null;

/**
 * Verifying requires the account's own session (the API enforces it), and an explicit click
 * so link scanners that execute JavaScript cannot consume the token.
 */
export function VerifyEmailStatus() {
  const linkToken = useLinkToken();
  const { status, user, markEmailVerified } = useAuth();
  const [token, setToken] = useState<string | null>(linkToken);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<Result>(null);

  useEffect(() => {
    if (linkToken) sessionStorage.setItem(PENDING_VERIFY_TOKEN_KEY, linkToken);
    else setToken(sessionStorage.getItem(PENDING_VERIFY_TOKEN_KEY));
  }, [linkToken]);

  const forget = () => sessionStorage.removeItem(PENDING_VERIFY_TOKEN_KEY);

  if (status === 'loading') {
    return <Message role="status">Đang tải…</Message>;
  }

  if (!user) {
    return (
      <div className="space-y-4 text-sm text-slate-700">
        <p>Vui lòng đăng nhập vào tài khoản đã đăng ký để hoàn tất xác thực email.</p>
        <Link
          href="/login?next=/verify-email"
          className="inline-flex rounded-lg bg-brand-600 px-4 py-2.5 font-medium text-white hover:bg-brand-700"
        >
          Đăng nhập
        </Link>
      </div>
    );
  }

  const home = ROLE_HOME[user.role];

  if (result?.kind === 'success' || user.emailVerified) {
    return (
      <div role="status" className="space-y-4 text-sm text-slate-700">
        <p>Email của bạn đã được xác thực. Cảm ơn bạn!</p>
        <Link href={home} className="font-medium text-brand-600 hover:underline">
          Tiếp tục
        </Link>
      </div>
    );
  }

  if (!token) {
    return (
      <div role="alert" className="space-y-3 text-sm text-slate-700">
        <p>Liên kết xác thực không hợp lệ.</p>
        <p>Bạn có thể bấm “Gửi lại email” trên thanh thông báo trong trang tài khoản.</p>
        <Link href={home} className="font-medium text-brand-600 hover:underline">
          Về trang của tôi
        </Link>
      </div>
    );
  }

  const confirm = async () => {
    setSubmitting(true);
    try {
      await authApi.verifyEmail(token);
      forget();
      markEmailVerified();
      setResult({ kind: 'success' });
    } catch (err) {
      // Keep the token: a wrong-account attempt does not burn it, so the user can sign in
      // to the right account and retry.
      setResult({ kind: 'error', message: describeError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 text-sm text-slate-700">
      {result?.kind === 'error' ? <Message role="alert">{result.message}</Message> : null}
      <p>
        Xác thực email <span className="font-medium">{user.email}</span> cho tài khoản của bạn.
      </p>
      <Button onClick={confirm} loading={submitting} className="w-full">
        Xác thực email
      </Button>
    </div>
  );
}

function Message({ role, children }: { role: 'status' | 'alert'; children: string }) {
  return (
    <p role={role} aria-live="polite" className="text-sm text-slate-600">
      {children}
    </p>
  );
}
