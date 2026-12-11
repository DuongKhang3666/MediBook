'use client';

import type { AuthUser, GoogleLoginInput, LoginInput, RegisterInput } from '@medibook/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { onSessionExpired, refreshSession } from '@/lib/api-client';
import { disconnectNotifications, reconnectNotifications } from '@/lib/socket';
import { authApi } from './api/auth-api';

export const SESSION_QUERY_KEY = ['auth', 'session'] as const;

type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  /** True after an explicit logout: guards then send users to /login without `?next=`. */
  signedOut: boolean;
  login: (input: LoginInput) => Promise<AuthUser>;
  register: (input: RegisterInput) => Promise<AuthUser>;
  loginWithGoogle: (input: GoogleLoginInput) => Promise<AuthUser>;
  logout: () => Promise<void>;
  /** Updates the cached user after the email link was confirmed. */
  markEmailVerified: () => void;
  /** Replaces the cached user with the API's answer after an account edit (name, avatar…). */
  updateUser: (user: AuthUser) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Restores the session from the refresh cookie on start-up (SYSTEM_DESIGN 13.2). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    // A network failure at start-up is treated as signed out; the user can retry by logging in.
    queryFn: async () => (await refreshSession().catch(() => null))?.user ?? null,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });

  const [signedOut, setSignedOut] = useState(false);
  const setUser = useCallback(
    (user: AuthUser | null) => queryClient.setQueryData(SESSION_QUERY_KEY, user),
    [queryClient],
  );

  useEffect(() => onSessionExpired(() => setUser(null)), [setUser]);

  // The /notifications socket follows the signed-in user (SYSTEM_DESIGN 7.2): a new user means a
  // new handshake with their token; no user means no socket.
  const userId = session.data?.id ?? null;
  useEffect(() => {
    if (userId) reconnectNotifications();
    else disconnectNotifications();
  }, [userId]);

  const value = useMemo<AuthContextValue>(() => {
    const user = session.data ?? null;
    const withUser = async (promise: Promise<AuthUser>) => {
      const next = await promise;
      setSignedOut(false);
      setUser(next);
      return next;
    };
    return {
      status: session.isPending ? 'loading' : user ? 'authenticated' : 'unauthenticated',
      user,
      signedOut,
      login: (input) => withUser(authApi.login(input)),
      register: (input) => withUser(authApi.register(input)),
      loginWithGoogle: (input) => withUser(authApi.google(input)),
      markEmailVerified: () => {
        if (user) setUser({ ...user, emailVerified: true });
      },
      updateUser: (next) => {
        if (user && next.id === user.id) setUser(next);
      },
      logout: async () => {
        try {
          await authApi.logout();
        } finally {
          // Drop every cached query that belonged to the previous user.
          queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_QUERY_KEY[0] });
          setSignedOut(true);
          setUser(null);
        }
      },
    };
  }, [session.data, session.isPending, signedOut, setUser, queryClient]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
