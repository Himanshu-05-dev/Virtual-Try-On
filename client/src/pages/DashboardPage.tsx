import { useCallback, useEffect, useState } from 'react';
import type { HealthResponse } from '@tryon/shared';
import { useAuth } from '../context/auth-context';
import { API_URL } from '../lib/api';

function StatusBadge({ label, healthy }: { label: string; healthy: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
        healthy ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${healthy ? 'bg-emerald-400' : 'bg-rose-400'}`} />
      {label}: {healthy ? 'Connected' : 'Unavailable'}
    </span>
  );
}

export function DashboardPage() {
  const { me, signOut } = useAuth();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const checkHealth = useCallback(async () => {
    setHealthError(null);
    try {
      const response = await fetch(`${API_URL}/api/health`);
      const data = (await response.json()) as HealthResponse;
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setHealthError(err instanceof Error ? err.message : 'Unable to reach API');
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  return (
    <div className="min-h-screen p-6">
      <header className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Virtual Try-On</h1>
          <p className="text-xs text-slate-400">
            Signed in as {me?.user.email ?? me?.user.id} · Consent v
            {me?.profile.consent_policy_version}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void signOut()}
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
        >
          Sign out
        </button>
      </header>

      <main className="mx-auto mt-8 max-w-4xl space-y-6">
        <section className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/60 p-10 text-center">
          <h2 className="text-lg font-medium text-white">Your dashboard is ready</h2>
          <p className="mt-2 text-sm text-slate-400">
            Phase 0B authentication and consent are complete. Avatar customization and try-on
            features will appear here in later phases.
          </p>
        </section>

        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3">
          <span className="text-xs font-medium text-slate-400">System Health</span>
          {healthError ? (
            <span className="text-xs text-rose-300">{healthError}</span>
          ) : health ? (
            <div className="flex flex-wrap gap-2">
              <StatusBadge label="API" healthy={health.ok} />
              <StatusBadge label="Redis" healthy={health.redis} />
              <StatusBadge label="Supabase" healthy={health.db} />
            </div>
          ) : (
            <span className="text-xs text-slate-500">Checking...</span>
          )}
        </section>
      </main>
    </div>
  );
}
