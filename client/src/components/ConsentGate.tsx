import { useState } from 'react';
import { useAuth } from '../context/auth-context';

export function ConsentGate() {
  const { me, acceptConsent, signOut } = useAuth();
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const policyVersion = me?.requiredPolicyVersion ?? '2026-01';

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!checked || submitting) {
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await acceptConsent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save your consent');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <section className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl">
        <div className="mb-4">
          <span className="inline-flex items-center rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
            Privacy &amp; Terms · Policy {policyVersion}
          </span>
          <h1 className="mt-3 text-xl font-semibold text-white">Before you start</h1>
          <p className="mt-1 text-sm text-slate-300">
            Signed in as <span className="font-medium text-white">{me?.user.email ?? 'user'}</span>.
            Please review what this app stores before continuing.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
          <p className="font-medium text-slate-100">What we store:</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-slate-300">
            <li>Your account identifier, email, and consent acceptance timestamp.</li>
            <li>Avatar selections and optional body measurements you choose to save.</li>
            <li>Product links and cleaned product images you submit for virtual try-on.</li>
            <li>Generated try-on images stored in private storage for your account.</li>
          </ul>
          <p className="mt-3 text-xs text-slate-400">
            If this policy version is updated later, we will ask you to review and accept again.
          </p>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
            />
            <span>
              I understand what data is stored and accept the Terms of Service and Privacy Policy (
              <code className="font-mono">{policyVersion}</code>).
            </span>
          </label>

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Sign out
            </button>
            <button
              type="submit"
              disabled={!checked || submitting}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Accept and continue'}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
