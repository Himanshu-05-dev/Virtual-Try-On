import { useCallback, useEffect, useState } from 'react';
import type { HealthResponse } from '@tryon/shared';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

type StatusRowProps = {
  label: string;
  healthy: boolean;
};

function StatusRow({ label, healthy }: StatusRowProps) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-4 py-3">
      <span className="text-sm font-medium text-slate-200">{label}</span>
      <span
        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
          healthy ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
        }`}
      >
        {healthy ? 'Connected' : 'Unavailable'}
      </span>
    </div>
  );
}

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const checkHealth = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const response = await fetch(`${API_URL}/api/health`);
      const data = (await response.json()) as HealthResponse;
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setFetchError(err instanceof Error ? err.message : 'Unable to reach API');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-white">Virtual Try-On</h1>
            <p className="mt-1 text-xs text-slate-400">Phase 0A — System Health Check</p>
          </div>
          <button
            type="button"
            onClick={() => void checkHealth()}
            disabled={loading}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            {loading ? 'Checking...' : 'Refresh'}
          </button>
        </div>

        {fetchError ? (
          <div className="rounded-lg border border-rose-800/60 bg-rose-950/40 p-4 text-sm text-rose-200">
            Could not reach API at <code className="font-mono">{API_URL}</code>: {fetchError}
          </div>
        ) : health ? (
          <div className="space-y-2.5">
            <StatusRow label="Overall API (/api/health)" healthy={health.ok} />
            <StatusRow label="Redis (BullMQ)" healthy={health.redis} />
            <StatusRow label="Supabase (DB)" healthy={health.db} />
          </div>
        ) : (
          <p className="text-sm text-slate-400">Checking backend services...</p>
        )}
      </section>
    </main>
  );
}
