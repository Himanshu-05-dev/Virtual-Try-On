import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AvatarWithPreview,
  OutfitRecord,
  ProductSummary,
  RenderEvent,
  RenderJobSnapshot,
  SlotName,
} from '@tryon/shared';
import {
  createOutfit,
  fetchJobSnapshot,
  fetchOutfits,
  fetchProducts,
  removeOutfitSlot,
  renderOutfit,
  setOutfitSlot,
  streamJobEvents,
} from '../lib/outfitApi';

const SLOT_ORDER: readonly { slot: SlotName; label: string }[] = [
  { slot: 'bottom', label: 'Bottom' },
  { slot: 'top', label: 'Top' },
  { slot: 'dress', label: 'Dress (replaces Top & Bottom)' },
  { slot: 'outer', label: 'Outerwear' },
  { slot: 'feet', label: 'Shoes (Phase 7)' },
  { slot: 'eyes', label: 'Sunglasses (Phase 6)' },
  { slot: 'ears', label: 'Earrings (Phase 6)' },
];

interface StepCardState {
  index: number;
  slot: SlotName;
  status: 'pending' | 'running' | 'done' | 'failed';
  imageUrl: string | null;
  cached: boolean;
  skipped?: boolean;
  message?: string;
  error?: string;
}

function snapshotToStepCards(snapshot: RenderJobSnapshot): StepCardState[] {
  return snapshot.steps.map((s) => ({
    index: s.index,
    slot: s.slot,
    status: s.status,
    imageUrl: s.imageUrl,
    cached: s.cached,
    skipped: s.skipped,
    message: s.message,
    error: s.error,
  }));
}

export function OutfitTester({ avatars }: { avatars: AvatarWithPreview[] }) {
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [outfits, setOutfits] = useState<OutfitRecord[]>([]);
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>('');
  const [activeOutfit, setActiveOutfit] = useState<OutfitRecord | null>(null);

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [mutatingSlot, setMutatingSlot] = useState<SlotName | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [rendering, setRendering] = useState(false);
  const [currentJobId, setCurrentJobId] = useState<string | null>(null);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [stepCards, setStepCards] = useState<StepCardState[]>([]);
  const [finalImageUrl, setFinalImageUrl] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    setLoadingInitial(true);
    setError(null);
    try {
      const [prods, existingOutfits] = await Promise.all([fetchProducts(), fetchOutfits()]);
      setProducts(prods);
      setOutfits(existingOutfits);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load products or outfits');
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadData]);

  useEffect(() => {
    if (avatars.length === 0) {
      setSelectedAvatarId('');
      setActiveOutfit(null);
      return;
    }

    if (!selectedAvatarId || !avatars.some((a) => a.id === selectedAvatarId)) {
      setSelectedAvatarId(avatars[0].id);
    }
  }, [avatars, selectedAvatarId]);

  useEffect(() => {
    if (!selectedAvatarId) {
      setActiveOutfit(null);
      return;
    }
    const match = outfits.find((o) => o.avatar_id === selectedAvatarId) ?? null;
    setActiveOutfit(match);
  }, [outfits, selectedAvatarId]);

  const productsByCategory = useMemo(() => {
    const grouped = new Map<SlotName, ProductSummary[]>();
    for (const p of products) {
      const list = grouped.get(p.category) ?? [];
      list.push(p);
      grouped.set(p.category, list);
    }
    return grouped;
  }, [products]);

  const ensureOutfitForSelectedAvatar = async (): Promise<OutfitRecord> => {
    if (activeOutfit) {
      return activeOutfit;
    }
    const created = await createOutfit(selectedAvatarId);
    setOutfits((prev) => [created, ...prev]);
    setActiveOutfit(created);
    return created;
  };

  const handleSlotChange = async (slot: SlotName, productId: string) => {
    if (!selectedAvatarId) return;
    setMutatingSlot(slot);
    setError(null);
    try {
      const outfit = await ensureOutfitForSelectedAvatar();
      const updated = productId
        ? await setOutfitSlot(outfit.id, slot, productId)
        : await removeOutfitSlot(outfit.id, slot);
      setActiveOutfit(updated);
      setOutfits((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update slot');
    } finally {
      setMutatingSlot(null);
    }
  };

  const applyEvent = (event: RenderEvent, totalCountRef: { current: number }) => {
    switch (event.type) {
      case 'job_started':
        totalCountRef.current = event.total;
        setProgressText(`Starting render (0/${event.total})...`);
        break;
      case 'step_started':
        setProgressText(
          `Applying ${event.slot} (${event.index}/${Math.max(1, totalCountRef.current)})...`,
        );
        setStepCards((prev) => {
          const exists = prev.some((s) => s.index === event.index);
          if (exists) {
            return prev.map((s) =>
              s.index === event.index ? { ...s, status: 'running', error: undefined } : s,
            );
          }
          return [
            ...prev,
            {
              index: event.index,
              slot: event.slot,
              status: 'running',
              imageUrl: null,
              cached: false,
            },
          ];
        });
        break;
      case 'step_done':
        setStepCards((prev) =>
          prev.map((s) =>
            s.index === event.index
              ? {
                  ...s,
                  status: 'done',
                  imageUrl: event.imageUrl,
                  cached: event.cached,
                  skipped: event.skipped,
                  message: event.message,
                }
              : s,
          ),
        );
        if (event.imageUrl && !event.skipped) {
          setFinalImageUrl(event.imageUrl);
        }
        break;
      case 'step_failed':
        setRendering(false);
        setRenderError(`Step "${event.slot}" failed: ${event.message}`);
        setProgressText('Render stopped on failed step');
        setStepCards((prev) =>
          prev.map((s) =>
            s.index === event.index ? { ...s, status: 'failed', error: event.message } : s,
          ),
        );
        break;
      case 'job_done':
        setRendering(false);
        setProgressText('Render complete');
        if (event.imageUrl) {
          setFinalImageUrl(event.imageUrl);
        }
        break;
      case 'job_cancelled':
        setRendering(false);
        setProgressText(event.message);
        break;
    }
  };

  const handleRender = async () => {
    if (!activeOutfit || rendering) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRendering(true);
    setRenderError(null);
    setError(null);
    setFinalImageUrl(null);
    setStepCards([]);
    setProgressText('Queueing render job...');

    try {
      const { jobId, deduped } = await renderOutfit(activeOutfit.id);
      setCurrentJobId(jobId);
      if (deduped) {
        setProgressText('Attached to running render...');
      }

      const snapshot = await fetchJobSnapshot(jobId);
      setStepCards(snapshotToStepCards(snapshot));
      if (snapshot.finalImageUrl) {
        setFinalImageUrl(snapshot.finalImageUrl);
      }

      const totalCountRef = { current: snapshot.totalSteps };
      let lastSeq = snapshot.lastSeq;

      if (snapshot.status === 'done') {
        setRendering(false);
        setProgressText('Render complete');
        return;
      }
      if (snapshot.status === 'failed') {
        setRendering(false);
        setRenderError(snapshot.error ?? 'Render failed');
        setProgressText('Render stopped on failed step');
        return;
      }

      try {
        await streamJobEvents(jobId, {
          sinceSeq: lastSeq,
          signal: controller.signal,
          onEvent: (ev) => {
            lastSeq = Math.max(lastSeq, ev.seq);
            applyEvent(ev, totalCountRef);
          },
        });
      } catch (streamErr) {
        if (controller.signal.aborted) {
          return;
        }
        // Fallback snapshot sync in case SSE disconnected mid-stream
        const latest = await fetchJobSnapshot(jobId).catch(() => null);
        if (latest) {
          setStepCards(snapshotToStepCards(latest));
          if (latest.finalImageUrl) setFinalImageUrl(latest.finalImageUrl);
          if (latest.status === 'done') {
            setRendering(false);
            setProgressText('Render complete');
            return;
          }
          if (latest.status === 'failed') {
            setRendering(false);
            setRenderError(latest.error ?? 'Render failed');
            return;
          }
        }
        throw streamErr;
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setRendering(false);
        setRenderError(err instanceof Error ? err.message : 'Unable to start render');
        setProgressText(null);
      }
    }
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white">Try-On Pipeline Test (Phase 3)</h2>
          <p className="text-xs text-slate-400">
            Select an avatar and your seeded products, then render through BullMQ + Mock provider.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
        >
          Refresh products
        </button>
      </div>

      {loadingInitial ? (
        <p className="text-sm text-slate-400">Loading products and outfits...</p>
      ) : avatars.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
          Create and save an avatar above first to test outfit rendering.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300">
                Choose avatar
                <select
                  value={selectedAvatarId}
                  onChange={(e) => setSelectedAvatarId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  {avatars.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.gender} · {a.body_type} · {a.skin_tone} ({a.height_cm} cm)
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {products.length === 0 ? (
              <div className="rounded-xl border border-amber-700/50 bg-amber-950/20 p-4 text-xs text-amber-200">
                No products found for your account. Run{' '}
                <code className="font-mono">npm run seed:dev -- &lt;your-user-uuid&gt;</code> to
                seed dummy products.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {SLOT_ORDER.map(({ slot, label }) => {
                  const options = productsByCategory.get(slot) ?? [];
                  const selectedProductId = activeOutfit?.slots[slot] ?? '';

                  return (
                    <label
                      key={slot}
                      className="block rounded-xl border border-slate-800 bg-slate-950/50 p-3"
                    >
                      <span className="block text-xs font-medium text-slate-300">{label}</span>
                      <select
                        value={selectedProductId ?? ''}
                        disabled={mutatingSlot === slot || options.length === 0}
                        onChange={(e) => void handleSlotChange(slot, e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                      >
                        <option value="">
                          {options.length === 0 ? 'No seeded item' : '— None —'}
                        </option>
                        {options.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title ?? p.category}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            )}

            {error && (
              <div className="rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-xs text-rose-200">
                {error}
              </div>
            )}

            {renderError && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-xs text-rose-200">
                <span>{renderError}</span>
                <button
                  type="button"
                  onClick={() => void handleRender()}
                  className="rounded-md bg-rose-600 px-3 py-1 font-semibold text-white transition hover:bg-rose-500"
                >
                  Retry Render
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-slate-400">
                {progressText ?? 'Ready to render'}
                {currentJobId && (
                  <span className="ml-2 font-mono text-[10px] text-slate-500">
                    ({currentJobId.slice(0, 8)})
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={rendering || !activeOutfit}
                onClick={() => void handleRender()}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {rendering ? 'Rendering...' : 'Render Outfit'}
              </button>
            </div>
          </div>

          <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
            <span className="text-xs font-medium text-slate-300">Latest Output</span>
            {finalImageUrl ? (
              <img
                src={finalImageUrl}
                alt="Latest try-on result"
                className="aspect-[3/4] w-full max-w-[260px] rounded-xl border border-slate-800 object-contain"
              />
            ) : (
              <div className="flex aspect-[3/4] w-full max-w-[260px] items-center justify-center rounded-xl border border-dashed border-slate-800 text-center text-xs text-slate-500">
                Rendered step images will appear here live.
              </div>
            )}
          </div>
        </div>
      )}

      {stepCards.length > 0 && (
        <div className="mt-6 border-t border-slate-800 pt-5">
          <h3 className="mb-3 text-xs font-semibold tracking-wide text-slate-300 uppercase">
            Render Steps
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {stepCards.map((step) => (
              <div
                key={step.index}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white capitalize">
                    {step.index}. {step.slot}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      step.status === 'done'
                        ? step.skipped
                          ? 'bg-slate-700/60 text-slate-300'
                          : step.cached
                            ? 'bg-cyan-500/15 text-cyan-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        : step.status === 'failed'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-indigo-500/15 text-indigo-300'
                    }`}
                  >
                    {step.skipped
                      ? 'Skipped'
                      : step.status === 'done'
                        ? step.cached
                          ? 'Cached'
                          : 'Done'
                        : step.status}
                  </span>
                </div>

                {step.message && <p className="mt-2 text-[11px] text-slate-400">{step.message}</p>}
                {step.error && <p className="mt-2 text-[11px] text-rose-300">{step.error}</p>}

                {step.imageUrl && (
                  <img
                    src={step.imageUrl}
                    alt={`Step ${step.index} ${step.slot}`}
                    className="mt-2.5 aspect-[3/4] w-full rounded-lg border border-slate-800 object-contain"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
