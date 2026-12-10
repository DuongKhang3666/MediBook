'use client';

import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { useState } from 'react';
import { useAuth } from '../auth-provider';
import { usePostAuthRedirect } from '../hooks/use-post-auth-redirect';
import { FormError } from './form-error';

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

/** Google Identity Services button (SYSTEM_DESIGN 10.3). Hidden when no client id is configured. */
export function GoogleSignIn() {
  const { loginWithGoogle } = useAuth();
  const redirect = usePostAuthRedirect();
  const [error, setError] = useState<unknown>(null);

  if (!GOOGLE_CLIENT_ID) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-xs uppercase text-slate-400">
        <span className="h-px flex-1 bg-slate-200" />
        hoặc
        <span className="h-px flex-1 bg-slate-200" />
      </div>
      <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
        <div className="flex justify-center">
          <GoogleLogin
            text="continue_with"
            onSuccess={async ({ credential }) => {
              if (!credential) return;
              setError(null);
              try {
                redirect(await loginWithGoogle({ idToken: credential }));
              } catch (err) {
                setError(err);
              }
            }}
            onError={() => setError(new Error('google'))}
          />
        </div>
      </GoogleOAuthProvider>
      <FormError error={error} />
    </div>
  );
}
