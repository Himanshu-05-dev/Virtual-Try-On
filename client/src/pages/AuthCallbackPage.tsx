import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';

function parseOAuthErrorFromUrl(): string | null {
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));

  const errorCode = searchParams.get('error') || hashParams.get('error');
  const errorDescription =
    searchParams.get('error_description') || hashParams.get('error_description');

  if (!errorCode && !errorDescription) {
    return null;
  }

  if (errorCode === 'access_denied') {
    return 'Google sign-in was cancelled. You can try again whenever you are ready.';
  }

  return errorDescription || `Sign-in failed (${errorCode}). Please try again.`;
}

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(() => parseOAuthErrorFromUrl());

  useEffect(() => {
    if (error) {
      return;
    }

    let settled = false;

    const finishWithSession = () => {
      if (settled) {
        return;
      }
      settled = true;
      navigate('/', { replace: true });
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        finishWithSession();
      }
    });

    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (settled) {
        return;
      }
      if (sessionError) {
        settled = true;
        setError(sessionError.message || 'Unable to complete sign-in. Please try again.');
        return;
      }
      if (data.session) {
        finishWithSession();
      }
    });

    const timeout = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setError('Sign-in did not complete in time. Please try again.');
      }
    }, 10000);

    return () => {
      subscription.unsubscribe();
      window.clearTimeout(timeout);
    };
  }, [error, navigate]);

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <section className="w-full max-w-md rounded-2xl border border-rose-800/60 bg-slate-900 p-6 shadow-xl">
          <h1 className="text-lg font-semibold text-white">Sign-in could not be completed</h1>
          <p className="mt-2 text-sm text-rose-200">{error}</p>
          <button
            type="button"
            onClick={() => navigate('/login', { replace: true })}
            className="mt-5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
          >
            Try again
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center shadow-xl">
        <h1 className="text-lg font-semibold text-white">Completing sign-in...</h1>
        <p className="mt-2 text-sm text-slate-400">
          Please wait while we verify your Google session.
        </p>
      </section>
    </main>
  );
}
