import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { Slots } from '@tryon/shared';
import { buildChain, type ChainProduct } from '../modules/outfit/index.js';
import { TryOnError, type TryOnInput, type TryOnProvider } from '../modules/tryon/index.js';
import type { UsageClient } from '../modules/users/index.js';
import {
  createInitialJobState,
  processRenderJob,
  type ActiveOutfitRender,
  type RenderDbAdapter,
  type RenderJobData,
  type RenderRedisStore,
  type RenderStorageAdapter,
  type StoredRenderEvent,
  type StoredRenderJobState,
} from './index.js';

function createInMemoryRenderStore(): {
  store: RenderRedisStore;
  published: Array<{ jobId: string; event: StoredRenderEvent }>;
} {
  const jobStates = new Map<string, StoredRenderJobState>();
  const activeRenders = new Map<string, ActiveOutfitRender>();
  const listeners = new Map<string, Set<(event: StoredRenderEvent) => void>>();
  const published: Array<{ jobId: string; event: StoredRenderEvent }> = [];

  const store: RenderRedisStore = {
    getJobState: async (jobId) => {
      const s = jobStates.get(jobId);
      return s ? (JSON.parse(JSON.stringify(s)) as StoredRenderJobState) : null;
    },
    setJobState: async (state) => {
      jobStates.set(state.jobId, JSON.parse(JSON.stringify(state)) as StoredRenderJobState);
    },
    getActiveRender: async (outfitId) => {
      const a = activeRenders.get(outfitId);
      return a ? { ...a } : null;
    },
    setActiveRender: async (outfitId, active) => {
      activeRenders.set(outfitId, { ...active });
    },
    clearActiveRenderIfMatch: async (outfitId, jobId) => {
      const a = activeRenders.get(outfitId);
      if (a && a.jobId === jobId) {
        activeRenders.delete(outfitId);
      }
    },
    publishJobEvent: async (jobId, event) => {
      published.push({ jobId, event });
      const subs = listeners.get(jobId);
      if (subs) {
        for (const cb of subs) cb(event);
      }
    },
    subscribeJobEvents: async (jobId, onEvent) => {
      let set = listeners.get(jobId);
      if (!set) {
        set = new Set();
        listeners.set(jobId, set);
      }
      set.add(onEvent);
      return async () => {
        set?.delete(onEvent);
      };
    },
  };

  return { store, published };
}

async function makePng(width: number, height: number, r: number, g: number, b: number) {
  return sharp({
    create: { width, height, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

function createInMemoryStorageAndDb(avatarBuffer: Buffer, productBuffers: Record<string, Buffer>) {
  const resultFiles = new Map<string, Buffer>();
  const doneRows = new Map<string, { image_path: string }>(); // key = `${userId}|${cacheKey}`
  const failedRows: Array<{ step: string; error: string }> = [];
  const usageLogs: Array<{ userId: string; action: string; createdAt: string }> = [];

  const storage: RenderStorageAdapter = {
    downloadAvatarBase: vi.fn(async () => avatarBuffer),
    downloadProduct: vi.fn(async (_userId, objectPath) => {
      const buf = productBuffers[objectPath];
      if (!buf) throw new Error(`Missing product ${objectPath}`);
      return buf;
    }),
    downloadResult: vi.fn(async (_userId, objectPath) => {
      const buf = resultFiles.get(objectPath);
      if (!buf) throw new Error(`Missing result ${objectPath}`);
      return buf;
    }),
    uploadResultWebp: vi.fn(async (userId, cacheKey, body) => {
      const p = `${userId}/${cacheKey}.webp`;
      resultFiles.set(p, body);
      return p;
    }),
  };

  const db: RenderDbAdapter = {
    findDoneCache: vi.fn(async (userId, cacheKey) => {
      return doneRows.get(`${userId}|${cacheKey}`) ?? null;
    }),
    insertDoneResult: vi.fn(async (row) => {
      // Mirrors partial unique index (user_id, cache_key) WHERE status = 'done' with ON CONFLICT DO NOTHING
      const k = `${row.user_id}|${row.cache_key}`;
      if (!doneRows.has(k)) {
        doneRows.set(k, { image_path: row.image_path });
      }
    }),
    insertFailedResult: vi.fn(async (row) => {
      failedRows.push({ step: row.step, error: row.error });
    }),
  };

  const usageClient: UsageClient = {
    countActionsSince: vi.fn(async (userId, action, sinceIso) => ({
      data: usageLogs.filter(
        (l) => l.userId === userId && l.action === action && l.createdAt >= sinceIso,
      ).length,
      error: null,
    })),
    insertAction: vi.fn(async (userId, action) => {
      usageLogs.push({ userId, action, createdAt: new Date().toISOString() });
      return { error: null };
    }),
  };

  return { storage, db, usageClient, resultFiles, doneRows, failedRows, usageLogs };
}

function buildJobFromSlots(params: {
  jobId: string;
  userId?: string;
  outfitId?: string;
  slots: Slots;
  products: Record<string, ChainProduct & { imagePath: string }>;
}): RenderJobData {
  const userId = params.userId ?? 'user-a';
  const outfitId = params.outfitId ?? 'outfit-1';
  const steps = buildChain({
    slots: params.slots,
    avatarAssetKey: 'f_slim_tone1_hair1',
    providerName: 'mock',
    productsById: params.products,
  });

  return {
    jobId: params.jobId,
    userId,
    outfitId,
    avatarId: 'avatar-1',
    avatarAssetKey: 'f_slim_tone1_hair1',
    avatarBaseImagePath: 'f_slim_tone1_hair1.png',
    providerName: 'mock',
    renderSignature: `sig-${params.jobId}`,
    steps: steps.map((s) => ({
      ...s,
      productImagePath: params.products[s.productId].imagePath,
    })),
  };
}

describe('processRenderJob (offline worker)', () => {
  it('resizes 1752x2336 avatar to 768x1024, downscales large garment <=1024, stores 768x1024 WebP, and reuses bottom cache when only top changes', async () => {
    const avatar1752 = await makePng(1752, 2336, 230, 200, 190);
    const largeGarment = await makePng(1600, 2000, 20, 60, 180);
    const top1 = await makePng(768, 1024, 200, 40, 40);
    const top2 = await makePng(768, 1024, 40, 180, 60);

    const { storage, db, usageClient, resultFiles, usageLogs } = createInMemoryStorageAndDb(
      avatar1752,
      {
        'user-a/bottom.png': largeGarment,
        'user-a/top1.png': top1,
        'user-a/top2.png': top2,
      },
    );

    const seenInputs: Array<{ pW: number; pH: number; gW: number; gH: number }> = [];
    const provider: TryOnProvider = {
      name: 'mock',
      tryOn: vi.fn(async (input: TryOnInput) => {
        const pMeta = await sharp(input.personImage).metadata();
        const gMeta = await sharp(input.garmentImage).metadata();
        seenInputs.push({
          pW: pMeta.width ?? 0,
          pH: pMeta.height ?? 0,
          gW: gMeta.width ?? 0,
          gH: gMeta.height ?? 0,
        });
        return {
          imageBuffer: await sharp(input.personImage).webp({ quality: 85 }).toBuffer(),
          mimeType: 'image/webp',
          durationMs: 5,
          costUsd: 0,
        };
      }),
    };

    const products: Record<string, ChainProduct & { imagePath: string }> = {
      p_bottom: {
        id: 'p_bottom',
        category: 'bottom',
        imageHash: 'h_bottom',
        imagePath: 'user-a/bottom.png',
      },
      p_top1: { id: 'p_top1', category: 'top', imageHash: 'h_top1', imagePath: 'user-a/top1.png' },
      p_top2: { id: 'p_top2', category: 'top', imageHash: 'h_top2', imagePath: 'user-a/top2.png' },
      p_eyes: { id: 'p_eyes', category: 'eyes', imageHash: 'h_eyes', imagePath: 'user-a/eyes.png' },
    };

    const { store } = createInMemoryRenderStore();

    // Run 1: bottom + top1 + eyes (overlay)
    const job1 = buildJobFromSlots({
      jobId: 'job-1',
      slots: { bottom: 'p_bottom', top: 'p_top1', eyes: 'p_eyes' },
      products,
    });
    await store.setJobState(createInitialJobState(job1));
    await store.setActiveRender(job1.outfitId, {
      jobId: job1.jobId,
      renderSignature: job1.renderSignature,
      status: 'queued',
    });

    await processRenderJob(job1, {
      store,
      storage,
      db,
      usageClient,
      getProvider: () => provider,
      dailyLimit: 10,
      isTryonEnabled: () => true,
      backoffMs: [0, 0, 0],
    });

    // Only bottom + top1 called provider; eyes was skipped; original 1752x2336 never passed
    expect(provider.tryOn).toHaveBeenCalledTimes(2);
    expect(seenInputs[0]).toEqual({ pW: 768, pH: 1024, gW: 819, gH: 1024 });
    expect(usageLogs).toHaveLength(2);

    const state1 = await store.getJobState('job-1');
    expect(state1?.status).toBe('done');
    expect(state1?.steps[2].skipped).toBe(true);
    expect(state1?.steps[2].message).toBe('Overlay not available yet');
    // job_done imagePath must be last non-skipped step (top1, not null from eyes)
    expect(state1?.finalImagePath).toBe(`user-a/${job1.steps[1].cacheKey}.webp`);

    // Verify stored WebP dimensions are 768x1024
    const storedBuf = resultFiles.get(`user-a/${job1.steps[0].cacheKey}.webp`)!;
    const storedMeta = await sharp(storedBuf).metadata();
    expect(storedMeta.format).toBe('webp');
    expect(storedMeta.width).toBe(768);
    expect(storedMeta.height).toBe(1024);

    // Run 2: change ONLY top (bottom + top2) -> bottom is cached, only 1 provider call!
    const job2 = buildJobFromSlots({
      jobId: 'job-2',
      slots: { bottom: 'p_bottom', top: 'p_top2' },
      products,
    });
    await store.setJobState(createInitialJobState(job2));
    await store.setActiveRender(job2.outfitId, {
      jobId: job2.jobId,
      renderSignature: job2.renderSignature,
      status: 'queued',
    });

    await processRenderJob(job2, {
      store,
      storage,
      db,
      usageClient,
      getProvider: () => provider,
      dailyLimit: 10,
      isTryonEnabled: () => true,
      backoffMs: [0, 0, 0],
    });

    expect(provider.tryOn).toHaveBeenCalledTimes(3); // +1 only (not +2!)
    expect(usageLogs).toHaveLength(3); // cached step did not count
    const state2 = await store.getJobState('job-2');
    expect(state2?.steps[0].cached).toBe(true);
    expect(state2?.steps[1].cached).toBe(false);
  });

  it('keeps step 1 cached when step 2 fails and resumes from step 2 on retry', async () => {
    const avatar = await makePng(768, 1024, 220, 220, 220);
    const garment = await makePng(768, 1024, 50, 50, 200);
    const { storage, db, usageClient, usageLogs } = createInMemoryStorageAndDb(avatar, {
      'user-a/bottom.png': garment,
      'user-a/top.png': garment,
    });

    let failStep2 = true;
    const provider: TryOnProvider = {
      name: 'mock',
      tryOn: vi.fn(async (input: TryOnInput) => {
        if (input.category === 'upper_body' && failStep2) {
          throw new TryOnError('BAD_INPUT', false, 'Simulated step 2 failure');
        }
        return { imageBuffer: input.personImage, mimeType: 'image/webp', durationMs: 5 };
      }),
    };

    const products: Record<string, ChainProduct & { imagePath: string }> = {
      p_bottom: {
        id: 'p_bottom',
        category: 'bottom',
        imageHash: 'h_bottom',
        imagePath: 'user-a/bottom.png',
      },
      p_top: { id: 'p_top', category: 'top', imageHash: 'h_top', imagePath: 'user-a/top.png' },
    };

    const { store } = createInMemoryRenderStore();

    const job1 = buildJobFromSlots({
      jobId: 'job-fail',
      slots: { bottom: 'p_bottom', top: 'p_top' },
      products,
    });
    await store.setJobState(createInitialJobState(job1));
    await processRenderJob(job1, {
      store,
      storage,
      db,
      usageClient,
      getProvider: () => provider,
      dailyLimit: 10,
      isTryonEnabled: () => true,
      backoffMs: [0, 0, 0],
    });

    const failedState = await store.getJobState('job-fail');
    expect(failedState?.status).toBe('failed');
    expect(failedState?.steps[0].status).toBe('done');
    expect(failedState?.steps[1].status).toBe('failed');

    // Retry with fixed provider: step 1 hits cache (0 provider calls), only step 2 runs
    failStep2 = false;
    const job2 = buildJobFromSlots({
      jobId: 'job-retry',
      slots: { bottom: 'p_bottom', top: 'p_top' },
      products,
    });
    await store.setJobState(createInitialJobState(job2));
    await processRenderJob(job2, {
      store,
      storage,
      db,
      usageClient,
      getProvider: () => provider,
      dailyLimit: 10,
      isTryonEnabled: () => true,
      backoffMs: [0, 0, 0],
    });

    const retryState = await store.getJobState('job-retry');
    expect(retryState?.status).toBe('done');
    expect(retryState?.steps[0].cached).toBe(true);
    expect(retryState?.steps[1].cached).toBe(false);
    // Calls: job1 step1 (1) + job1 step2 (1) + job2 step2 (1) = 3 total
    expect(provider.tryOn).toHaveBeenCalledTimes(3);
    expect(usageLogs).toHaveLength(3);
  });

  it('counts a retried step only once in usage_logs when retryable errors recover', async () => {
    const avatar = await makePng(768, 1024, 220, 220, 220);
    const garment = await makePng(768, 1024, 50, 50, 200);
    const { storage, db, usageClient, usageLogs } = createInMemoryStorageAndDb(avatar, {
      'user-a/top.png': garment,
    });

    let attempts = 0;
    const provider: TryOnProvider = {
      name: 'mock',
      tryOn: vi.fn(async (input: TryOnInput) => {
        attempts += 1;
        if (attempts < 3) {
          throw new TryOnError('PROVIDER_DOWN', true, 'Transient hiccup');
        }
        return { imageBuffer: input.personImage, mimeType: 'image/webp', durationMs: 5 };
      }),
    };

    const products = {
      p_top: {
        id: 'p_top',
        category: 'top' as const,
        imageHash: 'h_top',
        imagePath: 'user-a/top.png',
      },
    };

    const { store } = createInMemoryRenderStore();
    const job = buildJobFromSlots({ jobId: 'job-retried', slots: { top: 'p_top' }, products });
    await store.setJobState(createInitialJobState(job));

    await processRenderJob(job, {
      store,
      storage,
      db,
      usageClient,
      getProvider: () => provider,
      dailyLimit: 10,
      isTryonEnabled: () => true,
      backoffMs: [0, 0, 0],
    });

    expect(attempts).toBe(3);
    expect(usageLogs).toHaveLength(1);
    expect((await store.getJobState('job-retried'))?.status).toBe('done');
  });

  it('enforces DAILY_LIMIT_REACHED mid-render in the worker without calling provider on step 2', async () => {
    const avatar = await makePng(768, 1024, 220, 220, 220);
    const garment = await makePng(768, 1024, 50, 50, 200);
    const { storage, db, usageClient } = createInMemoryStorageAndDb(avatar, {
      'user-a/bottom.png': garment,
      'user-a/top.png': garment,
    });

    const provider: TryOnProvider = {
      name: 'mock',
      tryOn: vi.fn(async (input: TryOnInput) => ({
        imageBuffer: input.personImage,
        mimeType: 'image/webp',
        durationMs: 5,
      })),
    };

    const products = {
      p_bottom: {
        id: 'p_bottom',
        category: 'bottom' as const,
        imageHash: 'h_bottom',
        imagePath: 'user-a/bottom.png',
      },
      p_top: {
        id: 'p_top',
        category: 'top' as const,
        imageHash: 'h_top',
        imagePath: 'user-a/top.png',
      },
    };

    const { store } = createInMemoryRenderStore();
    const job = buildJobFromSlots({
      jobId: 'job-mid-limit',
      slots: { bottom: 'p_bottom', top: 'p_top' },
      products,
    });
    await store.setJobState(createInitialJobState(job));

    // Daily limit = 1 on a 2-step job: step 1 runs, step 2 is blocked mid-render
    await processRenderJob(job, {
      store,
      storage,
      db,
      usageClient,
      getProvider: () => provider,
      dailyLimit: 1,
      isTryonEnabled: () => true,
      backoffMs: [0, 0, 0],
    });

    expect(provider.tryOn).toHaveBeenCalledTimes(1);
    const state = await store.getJobState('job-mid-limit');
    expect(state?.status).toBe('failed');
    expect(state?.steps[0].status).toBe('done');
    expect(state?.steps[1].status).toBe('failed');
    const failEvent = state?.events.find((e) => e.type === 'step_failed');
    expect(failEvent && failEvent.type === 'step_failed' ? failEvent.code : null).toBe(
      'DAILY_LIMIT_REACHED',
    );
  });

  it('uses deterministic {userId}/{cacheKey}.webp paths so duplicate inserts produce zero orphan files', async () => {
    const avatar = await makePng(768, 1024, 220, 220, 220);
    const garment = await makePng(768, 1024, 50, 50, 200);
    const { storage, db, usageClient, resultFiles } = createInMemoryStorageAndDb(avatar, {
      'user-a/top.png': garment,
    });

    const provider: TryOnProvider = {
      name: 'mock',
      tryOn: vi.fn(async (input: TryOnInput) => ({
        imageBuffer: input.personImage,
        mimeType: 'image/webp',
        durationMs: 5,
      })),
    };

    const products = {
      p_top: {
        id: 'p_top',
        category: 'top' as const,
        imageHash: 'h_top',
        imagePath: 'user-a/top.png',
      },
    };

    const { store } = createInMemoryRenderStore();
    const job1 = buildJobFromSlots({ jobId: 'job-dup-1', slots: { top: 'p_top' }, products });
    const job2 = buildJobFromSlots({ jobId: 'job-dup-2', slots: { top: 'p_top' }, products });
    await store.setJobState(createInitialJobState(job1));
    await store.setJobState(createInitialJobState(job2));

    // Simulate two concurrent workers checking cache before either inserted (cache miss for both)
    vi.mocked(db.findDoneCache).mockResolvedValueOnce(null).mockResolvedValueOnce(null);

    await Promise.all([
      processRenderJob(job1, {
        store,
        storage,
        db,
        usageClient,
        getProvider: () => provider,
        dailyLimit: 10,
        isTryonEnabled: () => true,
        backoffMs: [0, 0, 0],
      }),
      processRenderJob(job2, {
        store,
        storage,
        db,
        usageClient,
        getProvider: () => provider,
        dailyLimit: 10,
        isTryonEnabled: () => true,
        backoffMs: [0, 0, 0],
      }),
    ]);

    // Deterministic key overwrites same object instead of leaving an orphan UUID file
    expect(Array.from(resultFiles.keys())).toEqual([`user-a/${job1.steps[0].cacheKey}.webp`]);
  });

  it('stops with job_cancelled when superseded by a newer active render job', async () => {
    const avatar = await makePng(768, 1024, 220, 220, 220);
    const garment = await makePng(768, 1024, 50, 50, 200);
    const { storage, db, usageClient } = createInMemoryStorageAndDb(avatar, {
      'user-a/top.png': garment,
    });

    const provider: TryOnProvider = {
      name: 'mock',
      tryOn: vi.fn(async (input: TryOnInput) => ({
        imageBuffer: input.personImage,
        mimeType: 'image/webp',
        durationMs: 5,
      })),
    };

    const products = {
      p_top: {
        id: 'p_top',
        category: 'top' as const,
        imageHash: 'h_top',
        imagePath: 'user-a/top.png',
      },
    };

    const { store } = createInMemoryRenderStore();
    const job1 = buildJobFromSlots({ jobId: 'job-old', slots: { top: 'p_top' }, products });
    await store.setJobState(createInitialJobState(job1));
    await store.setActiveRender(job1.outfitId, {
      jobId: 'job-newer',
      renderSignature: 'sig-newer',
      status: 'queued',
    });

    await processRenderJob(job1, {
      store,
      storage,
      db,
      usageClient,
      getProvider: () => provider,
      dailyLimit: 10,
      isTryonEnabled: () => true,
      backoffMs: [0, 0, 0],
    });

    expect(provider.tryOn).not.toHaveBeenCalled();
    expect((await store.getJobState('job-old'))?.status).toBe('cancelled');
  });
});
