import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { AcceptConsentRequest, MeResponse } from '@tryon/shared';
import { apiFetch } from '../lib/api';
import { supabase } from '../lib/supabase';
import { AuthContext } from './auth-context';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [meError, setMeError] = useState<string | null>(null);

  const loadMe = useCallback(async (activeSession: Session | null) => {
    if (!activeSession) {
      setMe(null);
      setMeError(null);
      return;
    }

    setMeError(null);
    try {
      const data = await apiFetch<MeResponse>('/api/me');
      setMe(data);
    } catch (err) {
      setMe(null);
      setMeError(err instanceof Error ? err.message : 'Unable to load account profile');
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    const init = async () => {
      try {
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession();
        if (!mounted) {
          return;
        }
        setSession(initialSession);
        await loadMe(initialSession);
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    void init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) {
        return;
      }
      setSession(nextSession);
      setLoading(true);
      void loadMe(nextSession).finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadMe]);

  const signInWithGoogle = useCallback(async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    if (error) {
      throw error;
    }
  }, []);

  const acceptConsent = useCallback(async () => {
    if (!me) {
      throw new Error('User profile is not loaded');
    }
    const payload: AcceptConsentRequest = {
      accepted: true,
      policyVersion: me.requiredPolicyVersion,
    };
    const updated = await apiFetch<MeResponse>('/api/me/consent', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMe(updated);
    setMeError(null);
  }, [me]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setMe(null);
    setMeError(null);
    setSession(null);
  }, []);

  const refreshMe = useCallback(async () => {
    setLoading(true);
    try {
      await loadMe(session);
    } finally {
      setLoading(false);
    }
  }, [loadMe, session]);

  return (
    <AuthContext.Provider
      value={{
        session,
        me,
        loading,
        meError,
        signInWithGoogle,
        acceptConsent,
        signOut,
        refreshMe,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
