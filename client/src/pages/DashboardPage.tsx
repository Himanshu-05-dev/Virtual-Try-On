import { useCallback, useEffect, useState } from 'react';
import {
  MAX_AVATARS_PER_USER,
  type AvatarCatalog,
  type AvatarCreateInput,
  type AvatarWithPreview,
  type HealthResponse,
} from '@tryon/shared';
import { AvatarCustomizer } from '../components/AvatarCustomizer';
import { AvatarPreview } from '../components/AvatarPreview';
import { OutfitTester } from '../components/OutfitTester';
import { useAuth } from '../context/auth-context';
import { API_URL } from '../lib/api';
import {
  clearAvatarPreviewCache,
  createAvatar,
  deleteAvatar,
  fetchAvatarCatalog,
  listAvatars,
  updateAvatar,
} from '../lib/avatarApi';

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

  const [catalog, setCatalog] = useState<AvatarCatalog | null>(null);
  const [avatars, setAvatars] = useState<AvatarWithPreview[]>([]);
  const [loadingAvatars, setLoadingAvatars] = useState(true);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [editingAvatar, setEditingAvatar] = useState<AvatarWithPreview | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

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

  const loadAvatarData = useCallback(async () => {
    setLoadingAvatars(true);
    setAvatarError(null);
    try {
      const [cat, list] = await Promise.all([fetchAvatarCatalog(), listAvatars()]);
      setCatalog(cat);
      setAvatars(list);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Unable to load avatars');
    } finally {
      setLoadingAvatars(false);
    }
  }, []);

  useEffect(() => {
    void checkHealth();
    void loadAvatarData();
  }, [checkHealth, loadAvatarData]);

  const handleSaveAvatar = async (input: AvatarCreateInput, editingId?: string) => {
    if (editingId) {
      const updated = await updateAvatar(editingId, input);
      setAvatars((prev) => prev.map((a) => (a.id === editingId ? updated : a)));
      setEditingAvatar(null);
      return;
    }

    const created = await createAvatar(input);
    setAvatars((prev) => [created, ...prev]);
  };

  const handleDeleteAvatar = async (id: string) => {
    setDeletingId(id);
    setAvatarError(null);
    try {
      await deleteAvatar(id);
      setAvatars((prev) => prev.filter((a) => a.id !== id));
      if (editingAvatar?.id === id) {
        setEditingAvatar(null);
      }
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Unable to delete avatar');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSignOut = async () => {
    clearAvatarPreviewCache();
    await signOut();
  };

  const getToneMeta = (skinToneValue: string) =>
    catalog?.skinTones.find((t) => t.value === skinToneValue) ?? {
      label: skinToneValue,
      swatchColor: '#C68B59',
    };

  const getBodyLabel = (bodyTypeValue: string) =>
    catalog?.bodyTypes.find((b) => b.value === bodyTypeValue)?.label ?? bodyTypeValue;

  return (
    <div className="min-h-screen p-6">
      <header className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Virtual Try-On</h1>
          <p className="text-xs text-slate-400">
            Signed in as {me?.user.email ?? me?.user.id} · Consent v
            {me?.profile.consent_policy_version}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
        >
          Sign out
        </button>
      </header>

      <main className="mx-auto mt-8 max-w-5xl space-y-8">
        {avatarError && (
          <div className="rounded-xl border border-rose-800/60 bg-rose-950/40 p-4 text-xs text-rose-200">
            {avatarError}
          </div>
        )}

        {loadingAvatars ? (
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
            Loading avatar catalog and saved avatars...
          </section>
        ) : (
          <>
            {catalog && (
              <AvatarCustomizer
                catalog={catalog}
                editingAvatar={editingAvatar}
                savedCount={avatars.length}
                onSave={handleSaveAvatar}
                onCancelEdit={() => setEditingAvatar(null)}
              />
            )}

            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">
                  Saved avatars ({avatars.length} / {MAX_AVATARS_PER_USER})
                </h2>
              </div>

              {avatars.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
                  No avatars saved yet. Customize your avatar above and click{' '}
                  <strong className="text-slate-200">Save avatar</strong>.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {avatars.map((avatar) => {
                    const toneMeta = getToneMeta(avatar.skin_tone);
                    return (
                      <article
                        key={avatar.id}
                        className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
                      >
                        <div className="flex flex-col items-center gap-3">
                          <AvatarPreview
                            imageUrl={avatar.imageUrl}
                            isPlaceholder={avatar.isPlaceholder}
                            assetKey={avatar.base_asset_key}
                            gender={avatar.gender}
                            bodyType={avatar.body_type}
                            skinToneSwatch={toneMeta.swatchColor ?? '#C68B59'}
                            skinToneLabel={toneMeta.label}
                          />
                        </div>

                        <div className="mt-4 space-y-1 text-xs text-slate-300">
                          <p className="font-semibold text-white capitalize">
                            {avatar.gender} · {getBodyLabel(avatar.body_type)} · {toneMeta.label}
                          </p>
                          <p className="text-slate-400">
                            {avatar.height_cm} cm · {avatar.weight_kg} kg
                            {avatar.chest_cm ? ` · Chest ${avatar.chest_cm} cm` : ''}
                            {avatar.waist_cm ? ` · Waist ${avatar.waist_cm} cm` : ''}
                            {avatar.hips_cm ? ` · Hips ${avatar.hips_cm} cm` : ''}
                          </p>
                        </div>

                        <div className="mt-4 flex gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingAvatar(avatar)}
                            className="flex-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === avatar.id}
                            onClick={() => void handleDeleteAvatar(avatar.id)}
                            className="flex-1 rounded-lg border border-rose-800/70 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-950/50 disabled:opacity-50"
                          >
                            {deletingId === avatar.id ? 'Deleting...' : 'Delete'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <OutfitTester avatars={avatars} />
          </>
        )}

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
