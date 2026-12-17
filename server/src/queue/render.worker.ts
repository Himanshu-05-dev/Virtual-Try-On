import type { SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import type { OutfitStepKind, SlotName } from '@tryon/shared';
import { logger } from '../lib/logger.js';
import { assertUserStoragePath } from '../lib/supabase.js';
import { AVATARS_BASE_BUCKET } from '../modules/avatar/index.js';
import { PRODUCTS_BUCKET } from '../modules/products/index.js';
import { TryOnError, slotToTryOnCategory, type TryOnProvider } from '../modules/tryon/index.js';
import {
  DailyLimitReachedError,
  assertDailyTryOnLimit,
  recordTryOnCall,
  type UsageClient,
} from '../modules/users/index.js';
import { emitJobEvent, type RenderRedisStore } from './render.events.js';
import type { RenderJobData } from './render.types.js';

export const RESULTS_BUCKET = 'results';
export const AVATAR_WORK_WIDTH = 768;
export const AVATAR_WORK_HEIGHT = 1024;
export const GARMENT_MAX_SIDE = 1024;
export const RESULT_WEBP_QUALITY = 85;
export const MAX_STEP_ATTEMPTS = 3;
export const DEFAULT_STEP_BACKOFF_MS = [0, 2000, 6000] as const;

export interface RenderStorageAdapter {
  downloadAvatarBase(objectPath: string): Promise<Buffer>;
  downloadProduct(userId: string, objectPath: string): Promise<Buffer>;
  downloadResult(userId: string, objectPath: string): Promise<Buffer>;
  uploadResultWebp(userId: string, cacheKey: string, body: Buffer): Promise<string>;
}

export interface TryOnResultDoneInsert {
  user_id: string;
  outfit_id: string;
  step: SlotName;
  cache_key: string;
  image_path: string;
  provider: string;
  duration_ms: number;
  cost_usd: number | null;
}

export interface TryOnResultFailedInsert {
  user_id: string;
  outfit_id: string;
  step: SlotName;
  cache_key: string;
  provider: string;
  error: string;
}

export interface RenderDbAdapter {
  findDoneCache(userId: string, cacheKey: string): Promise<{ image_path: string } | null>;
  insertDoneResult(row: TryOnResultDoneInsert): Promise<void>;
  insertFailedResult(row: TryOnResultFailedInsert): Promise<void>;
}

export function deterministicResultPath(userId: string, cacheKey: string): string {
  return assertUserStoragePath(userId, `${userId}/${cacheKey}.webp`);
}

export function createSupabaseRenderAdapters(supabaseAdmin: SupabaseClient): {
  storage: RenderStorageAdapter;
  db: RenderDbAdapter;
} {
  async function downloadFromBucket(bucket: string, objectPath: string): Promise<Buffer> {
    const { data, error } = await supabaseAdmin.storage.from(bucket).download(objectPath);
    if (error || !data) {
      throw new Error(`Failed to download ${bucket}/${objectPath}: ${error?.message ?? 'empty'}`);
    }
    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  const storage: RenderStorageAdapter = {
    downloadAvatarBase: (objectPath) => downloadFromBucket(AVATARS_BASE_BUCKET, objectPath),

    downloadProduct: (userId, objectPath) =>
      downloadFromBucket(PRODUCTS_BUCKET, assertUserStoragePath(userId, objectPath)),

    downloadResult: (userId, objectPath) =>
      downloadFromBucket(RESULTS_BUCKET, assertUserStoragePath(userId, objectPath)),

    async uploadResultWebp(userId: string, cacheKey: string, body: Buffer): Promise<string> {
      const resultPath = deterministicResultPath(userId, cacheKey);
      const { error } = await supabaseAdmin.storage
        .from(RESULTS_BUCKET)
        .upload(resultPath, body, { contentType: 'image/webp', upsert: true });

      if (error) {
        throw new Error(`Failed to upload ${RESULTS_BUCKET}/${resultPath}: ${error.message}`);
      }
      return resultPath;
    },
  };

  const db: RenderDbAdapter = {
    async findDoneCache(userId: string, cacheKey: string) {
      const { data, error } = await supabaseAdmin
        .from('tryon_results')
        .select('image_path')
        .eq('user_id', userId)
        .eq('cache_key', cacheKey)
        .eq('status', 'done')
        .maybeSingle<{ image_path: string | null }>();

      if (error) {
        throw new Error(`Failed to query tryon_results cache: ${error.message}`);
      }
      if (!data?.image_path) {
        return null;
      }
      return { image_path: data.image_path };
    },

    async insertDoneResult(row: TryOnResultDoneInsert) {
      // Partial unique index (user_id, cache_key) WHERE status = 'done' is used for deduplication.
      // PostgREST upsert cannot express partial index predicates, so insert and treat 23505 as ON CONFLICT DO NOTHING.
      const { error } = await supabaseAdmin.from('tryon_results').insert({
        ...row,
        status: 'done',
      });

      if (error && error.code !== '23505') {
        throw new Error(`Failed to insert tryon_results done row: ${error.message}`);
      }
    },

    async insertFailedResult(row: TryOnResultFailedInsert) {
      const { error } = await supabaseAdmin.from('tryon_results').insert({
        ...row,
        status: 'failed',
      });

      if (error) {
        logger.warn({ err: error.message }, 'Failed to insert tryon_results failed row');
      }
    },
  };

  return { storage, db };
}

export interface ProcessRenderJobDeps {
  store: RenderRedisStore;
  storage: RenderStorageAdapter;
  db: RenderDbAdapter;
  usageClient: UsageClient;
  getProvider: () => TryOnProvider;
  dailyLimit: number;
  isTryonEnabled: () => boolean;
  backoffMs?: readonly number[];
}

async function normalizeAvatarToWorkSize(rawBuffer: Buffer): Promise<Buffer> {
  return sharp(rawBuffer)
    .resize(AVATAR_WORK_WIDTH, AVATAR_WORK_HEIGHT, { fit: 'cover' })
    .webp({ quality: RESULT_WEBP_QUALITY })
    .toBuffer();
}

async function downscaleGarmentForProvider(rawBuffer: Buffer): Promise<Buffer> {
  return sharp(rawBuffer)
    .resize({
      width: GARMENT_MAX_SIDE,
      height: GARMENT_MAX_SIDE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: RESULT_WEBP_QUALITY })
    .toBuffer();
}

async function normalizeStepOutputToWorkSize(rawBuffer: Buffer): Promise<Buffer> {
  return sharp(rawBuffer)
    .resize(AVATAR_WORK_WIDTH, AVATAR_WORK_HEIGHT, { fit: 'cover' })
    .webp({ quality: RESULT_WEBP_QUALITY })
    .toBuffer();
}

async function isJobSuperseded(
  store: RenderRedisStore,
  outfitId: string,
  jobId: string,
): Promise<boolean> {
  const active = await store.getActiveRender(outfitId);
  return active !== null && active.jobId !== jobId;
}

function isClothingKind(kind: OutfitStepKind): kind is 'ai' {
  return kind === 'ai';
}

export async function processRenderJob(
  job: RenderJobData,
  deps: ProcessRenderJobDeps,
): Promise<void> {
  const backoff = deps.backoffMs ?? DEFAULT_STEP_BACKOFF_MS;

  if (await isJobSuperseded(deps.store, job.outfitId, job.jobId)) {
    await emitJobEvent(deps.store, job.jobId, {
      type: 'job_cancelled',
      message: 'Render superseded by a newer request',
    });
    return;
  }

  let currentBuffer: Buffer;
  try {
    const rawAvatar = await deps.storage.downloadAvatarBase(job.avatarBaseImagePath);
    currentBuffer = await normalizeAvatarToWorkSize(rawAvatar);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to load base avatar';
    await deps.store.clearActiveRenderIfMatch(job.outfitId, job.jobId);
    await emitJobEvent(deps.store, job.jobId, {
      type: 'step_failed',
      index: 1,
      slot: job.steps[0]?.slot ?? 'top',
      code: 'BAD_INPUT',
      retryable: false,
      message,
    });
    return;
  }

  await emitJobEvent(deps.store, job.jobId, {
    type: 'job_started',
    total: job.steps.length,
  });

  let lastNonSkippedImagePath: string | null = null;

  for (const step of job.steps) {
    if (await isJobSuperseded(deps.store, job.outfitId, job.jobId)) {
      await emitJobEvent(deps.store, job.jobId, {
        type: 'job_cancelled',
        message: 'Render superseded by a newer request',
      });
      return;
    }

    await emitJobEvent(deps.store, job.jobId, {
      type: 'step_started',
      index: step.index,
      slot: step.slot,
    });

    if (!isClothingKind(step.kind)) {
      await emitJobEvent(deps.store, job.jobId, {
        type: 'step_done',
        index: step.index,
        slot: step.slot,
        imagePath: null,
        cached: false,
        skipped: true,
        message: 'Overlay not available yet',
      });
      continue;
    }

    // 1. Check cache scoped by user_id
    const cached = await deps.db.findDoneCache(job.userId, step.cacheKey);
    if (cached?.image_path) {
      const verifiedCachePath = assertUserStoragePath(job.userId, cached.image_path);
      const cachedRaw = await deps.storage.downloadResult(job.userId, verifiedCachePath);
      currentBuffer = await normalizeStepOutputToWorkSize(cachedRaw);
      lastNonSkippedImagePath = verifiedCachePath;

      await emitJobEvent(deps.store, job.jobId, {
        type: 'step_done',
        index: step.index,
        slot: step.slot,
        imagePath: verifiedCachePath,
        cached: true,
      });
      continue;
    }

    // 2. Re-check global kill switch and daily limit before every real provider call
    if (!deps.isTryonEnabled()) {
      const message = 'Try-on rendering is temporarily disabled';
      await deps.db.insertFailedResult({
        user_id: job.userId,
        outfit_id: job.outfitId,
        step: step.slot,
        cache_key: step.cacheKey,
        provider: job.providerName,
        error: message,
      });
      await deps.store.clearActiveRenderIfMatch(job.outfitId, job.jobId);
      await emitJobEvent(deps.store, job.jobId, {
        type: 'step_failed',
        index: step.index,
        slot: step.slot,
        code: 'TRYON_DISABLED',
        retryable: false,
        message,
      });
      return;
    }

    try {
      await assertDailyTryOnLimit(deps.usageClient, job.userId, deps.dailyLimit);
    } catch (err) {
      if (err instanceof DailyLimitReachedError) {
        await deps.db.insertFailedResult({
          user_id: job.userId,
          outfit_id: job.outfitId,
          step: step.slot,
          cache_key: step.cacheKey,
          provider: job.providerName,
          error: err.message,
        });
        await deps.store.clearActiveRenderIfMatch(job.outfitId, job.jobId);
        await emitJobEvent(deps.store, job.jobId, {
          type: 'step_failed',
          index: step.index,
          slot: step.slot,
          code: err.code,
          retryable: false,
          message: err.message,
        });
        return;
      }
      throw err;
    }

    // 3. Load and downscale garment from products.image_path
    let garmentBuffer: Buffer;
    try {
      const rawGarment = await deps.storage.downloadProduct(job.userId, step.productImagePath);
      garmentBuffer = await downscaleGarmentForProvider(rawGarment);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load garment image';
      await deps.db.insertFailedResult({
        user_id: job.userId,
        outfit_id: job.outfitId,
        step: step.slot,
        cache_key: step.cacheKey,
        provider: job.providerName,
        error: message,
      });
      await deps.store.clearActiveRenderIfMatch(job.outfitId, job.jobId);
      await emitJobEvent(deps.store, job.jobId, {
        type: 'step_failed',
        index: step.index,
        slot: step.slot,
        code: 'BAD_INPUT',
        retryable: false,
        message,
      });
      return;
    }

    const provider = deps.getProvider();
    const category = slotToTryOnCategory(step.slot as 'top' | 'bottom' | 'dress' | 'outer');

    let stepOutputBuffer: Buffer | null = null;
    let durationMs = 0;
    let costUsd: number | null = null;
    let recordedUsage = false;

    for (let attempt = 1; attempt <= MAX_STEP_ATTEMPTS; attempt++) {
      if (attempt > 1) {
        const waitMs = backoff[attempt - 1] ?? 0;
        if (waitMs > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, waitMs);
          });
        }
      }

      if (!recordedUsage) {
        // Count each step once (first attempt only); retries do not consume additional quota.
        await recordTryOnCall(deps.usageClient, job.userId);
        recordedUsage = true;
      }

      try {
        const output = await provider.tryOn({
          personImage: currentBuffer,
          personMimeType: 'image/webp',
          garmentImage: garmentBuffer,
          garmentMimeType: 'image/webp',
          category,
        });

        stepOutputBuffer = await normalizeStepOutputToWorkSize(output.imageBuffer);
        durationMs = output.durationMs;
        costUsd = output.costUsd ?? null;
        break;
      } catch (err) {
        const tryOnErr =
          err instanceof TryOnError
            ? err
            : new TryOnError('UNKNOWN', false, err instanceof Error ? err.message : 'Step failed');

        if (tryOnErr.retryable && attempt < MAX_STEP_ATTEMPTS) {
          logger.warn(
            {
              jobId: job.jobId,
              slot: step.slot,
              attempt,
              code: tryOnErr.code,
            },
            'Retrying failed try-on step',
          );
          continue;
        }

        await deps.db.insertFailedResult({
          user_id: job.userId,
          outfit_id: job.outfitId,
          step: step.slot,
          cache_key: step.cacheKey,
          provider: provider.name,
          error: tryOnErr.message,
        });
        await deps.store.clearActiveRenderIfMatch(job.outfitId, job.jobId);
        await emitJobEvent(deps.store, job.jobId, {
          type: 'step_failed',
          index: step.index,
          slot: step.slot,
          code: tryOnErr.code,
          retryable: tryOnErr.retryable,
          message: tryOnErr.message,
        });
        return;
      }
    }

    if (!stepOutputBuffer) {
      return;
    }

    // 4. Deterministic upload ({userId}/{cacheKey}.webp) + idempotent DB insert
    const resultPath = await deps.storage.uploadResultWebp(
      job.userId,
      step.cacheKey,
      stepOutputBuffer,
    );

    await deps.db.insertDoneResult({
      user_id: job.userId,
      outfit_id: job.outfitId,
      step: step.slot,
      cache_key: step.cacheKey,
      image_path: resultPath,
      provider: provider.name,
      duration_ms: durationMs,
      cost_usd: costUsd,
    });

    currentBuffer = stepOutputBuffer;
    lastNonSkippedImagePath = resultPath;

    await emitJobEvent(deps.store, job.jobId, {
      type: 'step_done',
      index: step.index,
      slot: step.slot,
      imagePath: resultPath,
      cached: false,
    });
  }

  await deps.store.clearActiveRenderIfMatch(job.outfitId, job.jobId);
  await emitJobEvent(deps.store, job.jobId, {
    type: 'job_done',
    imagePath: lastNonSkippedImagePath,
  });
}
