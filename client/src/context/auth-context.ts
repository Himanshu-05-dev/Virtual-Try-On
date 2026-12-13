import { createContext, useContext } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { MeResponse } from '@tryon/shared';

export interface AuthContextValue {
  session: Session | null;
  me: MeResponse | null;
  loading: boolean;
  meError: string | null;
  signInWithGoogle: () => Promise<void>;
  acceptConsent: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
