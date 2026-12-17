import { createHash, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { OutfitRecord, RenderJobResponse, SlotName, Slots } from '@tryon/shared';
import { getAvatar, type AvatarClient, type AvatarManifest } from '../avatar/index.js';
import { getOwnedProduct, getOwnedProductsMap, type ProductClient } from '../products/index.js';
import type { TryOnProviderName } from '../tryon/index.js';
import { assertDailyTryOnLimit, type UsageClient } from '../users/index.js';
import {
  createInitialJobState,
  type RenderJobData,
  type RenderQueueClient,
  type RenderRedisStore,
} from '../../queue/index.js';
import { buildChain } from './chain.js';
import { applyItem, DEFAULT_MAX_CLOTHING_ITEMS, removeItem, validateSlots } from './slots.js';

export interface OutfitQueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}

export interface OutfitClient {
  listByUserId(userId: string): Promise<OutfitQueryResult<OutfitRecord[]>>;
  getById(userId: string, id: string): Promise<OutfitQueryResult<OutfitRecord>>;
  insert(userId: string, avatarId: string): Promise<OutfitQueryResult<OutfitRecord>>;
  updateSlots(userId: string, id: string, slots: Slots): Promise<OutfitQueryResult<OutfitRecord>>;
}

export class OutfitHttpError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'OutfitHttpError';
    this.status = status;
    this.code = code;
  }
}

const OUTFIT_COLUMNS = 'id, user_id, avatar_id, slots, created_at, updated_at';

export function createSupabaseOutfitClient(supabase: SupabaseClient): OutfitClient {
  return {
    async listByUserId(userId: string): Promise<OutfitQueryResult<OutfitRecord[]>> {
      const { data, error } = await supabase
        .from('outfits')
        .select(OUTFIT_COLUMNS)
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .returns<OutfitRecord[]>();

      return {
        data: data ?? [],
        error: error ? { message: error.message } : null,
      };
    },

    async getById(userId: string, id: string): Promise<OutfitQueryResult<OutfitRecord>> {
      const { data, error } = await supabase
        .from('outfits')
        .select(OUTFIT_COLUMNS)
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle<OutfitRecord>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },

    async insert(userId: string, avatarId: string): Promise<OutfitQueryResult<OutfitRecord>> {
      const { data, error } = await supabase
        .from('outfits')
        .insert({
          user_id: userId,
          avatar_id: avatarId,
          slots: {},
        })
        .select(OUTFIT_COLUMNS)
        .single<OutfitRecord>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },

    async updateSlots(
      userId: string,
      id: string,
      slots: Slots,
    ): Promise<OutfitQueryResult<OutfitRecord>> {
      const { data, error } = await supabase
        .from('outfits')
        .update({ slots })
        .eq('id', id)
        .eq('user_id', userId)
        .select(OUTFIT_COLUMNS)
        .maybeSingle<OutfitRecord>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },
  };
}

export async function listOutfits(
  outfitClient: OutfitClient,
  userId: string,
): Promise<OutfitRecord[]> {
  const { data, error } = await outfitClient.listByUserId(userId);
  if (error || !data) {
    throw new Error(`Failed to list outfits: ${error?.message ?? 'unknown'}`);
  }
  return data;
}

export async function getOutfit(
  outfitClient: OutfitClient,
  userId: string,
  outfitId: string,
): Promise<OutfitRecord | null> {
  const { data, error } = await outfitClient.getById(userId, outfitId);
  if (error) {
    throw new Error(`Failed to fetch outfit: ${error.message}`);
  }
  return data;
}

export async function createOutfit(
  outfitClient: OutfitClient,
  avatarClient: AvatarClient,
  avatarManifest: AvatarManifest,
  userId: string,
  avatarId: string,
): Promise<OutfitRecord> {
  const avatar = await getAvatar(avatarClient, avatarManifest, userId, avatarId);
  if (!avatar) {
    throw new OutfitHttpError(404, 'Avatar not found');
  }

  const { data, error } = await outfitClient.insert(userId, avatarId);
  if (error || !data) {
    throw new Error(`Failed to create outfit: ${error?.message ?? 'no row returned'}`);
  }
  return data;
}

export async function setOutfitSlot(
  outfitClient: OutfitClient,
  productClient: ProductClient,
  userId: string,
  outfitId: string,
  slot: SlotName,
  productId: string,
  maxClothingItems = DEFAULT_MAX_CLOTHING_ITEMS,
): Promise<OutfitRecord> {
  const outfit = await getOutfit(outfitClient, userId, outfitId);
  if (!outfit) {
    throw new OutfitHttpError(404, 'Outfit not found');
  }

  const product = await getOwnedProduct(productClient, userId, productId);
  if (!product) {
    throw new OutfitHttpError(404, 'Product not found');
  }

  if (product.category !== slot) {
    throw new OutfitHttpError(
      400,
      `Product category "${product.category}" does not match slot "${slot}"`,
    );
  }

  const nextSlots = applyItem(outfit.slots, { id: product.id, category: product.category });
  const validation = validateSlots(nextSlots, maxClothingItems);
  if (!validation.valid) {
    throw new OutfitHttpError(400, validation.errors.join('; '));
  }

  const { data, error } = await outfitClient.updateSlots(userId, outfitId, nextSlots);
  if (error || !data) {
    throw new Error(`Failed to update outfit slot: ${error?.message ?? 'not found'}`);
  }
  return data;
}

export async function removeOutfitSlot(
  outfitClient: OutfitClient,
  userId: string,
  outfitId: string,
  slot: SlotName,
): Promise<OutfitRecord> {
  const outfit = await getOutfit(outfitClient, userId, outfitId);
  if (!outfit) {
    throw new OutfitHttpError(404, 'Outfit not found');
  }

  const nextSlots = removeItem(outfit.slots, slot);
  const { data, error } = await outfitClient.updateSlots(userId, outfitId, nextSlots);
  if (error || !data) {
    throw new Error(`Failed to update outfit slot: ${error?.message ?? 'not found'}`);
  }
  return data;
}

export interface RequestOutfitRenderParams {
  userId: string;
  outfitId: string;
  outfitClient: OutfitClient;
  avatarClient: AvatarClient;
  productClient: ProductClient;
  usageClient: UsageClient;
  avatarManifest: AvatarManifest;
  providerName: TryOnProviderName;
  dailyLimit: number;
  maxClothingItems: number;
  isTryonEnabled: () => boolean;
  renderStore: RenderRedisStore;
  renderQueue: RenderQueueClient;
}

export async function requestOutfitRender(
  params: RequestOutfitRenderParams,
): Promise<RenderJobResponse> {
  if (!params.isTryonEnabled()) {
    throw new OutfitHttpError(503, 'Try-on rendering is temporarily disabled', 'TRYON_DISABLED');
  }

  const outfit = await getOutfit(params.outfitClient, params.userId, params.outfitId);
  if (!outfit) {
    throw new OutfitHttpError(404, 'Outfit not found');
  }

  const avatar = await getAvatar(
    params.avatarClient,
    params.avatarManifest,
    params.userId,
    outfit.avatar_id,
  );
  if (!avatar) {
    throw new OutfitHttpError(404, 'Avatar not found');
  }

  const validation = validateSlots(outfit.slots, params.maxClothingItems);
  if (!validation.valid) {
    throw new OutfitHttpError(400, validation.errors.join('; '));
  }

  const productIds = Object.values(outfit.slots).filter(
    (id): id is string => typeof id === 'string' && id.length > 0,
  );

  const productsById = await getOwnedProductsMap(params.productClient, params.userId, productIds);
  for (const id of productIds) {
    if (!productsById.has(id)) {
      throw new OutfitHttpError(404, 'Product not found');
    }
  }

  const chainSteps = buildChain({
    slots: outfit.slots,
    avatarAssetKey: avatar.base_asset_key,
    providerName: params.providerName,
    productsById: new Map(
      Array.from(productsById.entries()).map(([id, row]) => [
        id,
        { id: row.id, category: row.category, imageHash: row.image_hash },
      ]),
    ),
    maxClothingItems: params.maxClothingItems,
  });

  if (!chainSteps.some((step) => step.kind === 'ai')) {
    throw new OutfitHttpError(400, 'Add at least one clothing item to render', 'NOTHING_TO_RENDER');
  }

  await assertDailyTryOnLimit(params.usageClient, params.userId, params.dailyLimit);

  const renderSignature = createHash('sha256')
    .update(
      [
        outfit.id,
        avatar.base_asset_key,
        params.providerName,
        ...chainSteps.map((s) => s.cacheKey),
      ].join('|'),
    )
    .digest('hex');

  try {
    const active = await params.renderStore.getActiveRender(outfit.id);
    if (active && active.renderSignature === renderSignature) {
      const existingState = await params.renderStore.getJobState(active.jobId);
      if (
        existingState &&
        existingState.userId === params.userId &&
        (existingState.status === 'queued' || existingState.status === 'running')
      ) {
        return { jobId: active.jobId, deduped: true };
      }
    }

    const jobId = randomUUID();
    const jobData: RenderJobData = {
      jobId,
      userId: params.userId,
      outfitId: outfit.id,
      avatarId: avatar.id,
      avatarAssetKey: avatar.base_asset_key,
      avatarBaseImagePath: avatar.base_image_path,
      providerName: params.providerName,
      renderSignature,
      steps: chainSteps.map((step) => {
        const product = productsById.get(step.productId)!;
        return {
          index: step.index,
          slot: step.slot,
          kind: step.kind,
          productId: step.productId,
          productImagePath: product.image_path,
          cacheKey: step.cacheKey,
        };
      }),
    };

    const initialState = createInitialJobState(jobData);
    await params.renderStore.setJobState(initialState);
    await params.renderStore.setActiveRender(outfit.id, {
      jobId,
      renderSignature,
      status: 'queued',
    });
    await params.renderQueue.enqueue(jobData);

    return { jobId, deduped: false };
  } catch (err) {
    if (err instanceof OutfitHttpError) {
      throw err;
    }
    throw new OutfitHttpError(503, 'Render queue unavailable', 'QUEUE_UNAVAILABLE');
  }
}
