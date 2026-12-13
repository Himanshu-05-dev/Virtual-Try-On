import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/auth-context';
import { ConsentGate } from './ConsentGate';

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { session, me, loading, meError, refreshMe, signOut } = useAuth();

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <p className="text-sm text-slate-400">Checking your session...</p>
      </main>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  if (meError) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <section className="w-full max-w-md rounded-2xl border border-rose-800/60 bg-slate-900 p-6 shadow-xl">
          <h1 className="text-lg font-semibold text-white">Unable to verify profile</h1>
          <p className="mt-2 text-sm text-rose-200">{meError}</p>
          <div className="mt-5 flex gap-3">
            <button
              type="button"
              onClick={() => void refreshMe()}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-indigo-500"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Sign out
            </button>
          </div>
        </section>
      </main>
    );
  }

  if (!me || me.consentRequired) {
    return <ConsentGate />;
  }

  return <>{children}</>;
}
