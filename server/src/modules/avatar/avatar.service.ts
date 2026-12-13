import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_AVATARS_PER_USER,
  type AvatarCreateInput,
  type AvatarGender,
  type AvatarPreviewResponse,
  type AvatarRecord,
  type AvatarUpdateInput,
  type AvatarWithPreview,
} from '@tryon/shared';
import { logger } from '../../lib/logger.js';
import { getPreviewPath, resolveBaseAsset, type AvatarManifest } from './manifest.js';

export const AVATARS_BASE_BUCKET = 'avatars-base';
export const PREVIEW_URL_EXPIRES_SECONDS = 3600;

export interface AvatarQueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}

export interface AvatarInsertPayload {
  user_id: string;
  gender: AvatarGender;
  height_cm: number;
  weight_kg: number;
  chest_cm: number | null;
  waist_cm: number | null;
  hips_cm: number | null;
  body_type: string;
  skin_tone: string;
  hair_style: string;
  hair_color: string;
  base_asset_key: string;
  base_image_path: string;
}

export type AvatarUpdatePayload = Partial<Omit<AvatarInsertPayload, 'user_id'>>;

export interface AvatarClient {
  countByUserId(userId: string): Promise<AvatarQueryResult<number>>;
  listByUserId(userId: string): Promise<AvatarQueryResult<AvatarRecord[]>>;
  getById(userId: string, id: string): Promise<AvatarQueryResult<AvatarRecord>>;
  insert(payload: AvatarInsertPayload): Promise<AvatarQueryResult<AvatarRecord>>;
  updateById(
    userId: string,
    id: string,
    patch: AvatarUpdatePayload,
  ): Promise<AvatarQueryResult<AvatarRecord>>;
  deleteById(userId: string, id: string): Promise<AvatarQueryResult<boolean>>;
  createPreviewSignedUrl(previewPath: string, expiresInSeconds: number): Promise<string | null>;
}

export class AvatarLimitError extends Error {
  readonly code = 'AVATAR_LIMIT_REACHED';

  constructor() {
    super(`Maximum of ${MAX_AVATARS_PER_USER} avatars per user reached`);
    this.name = 'AvatarLimitError';
  }
}

const AVATAR_COLUMNS =
  'id, user_id, gender, height_cm, weight_kg, chest_cm, waist_cm, hips_cm, body_type, skin_tone, hair_style, hair_color, base_asset_key, base_image_path, created_at';

export function createSupabaseAvatarClient(
  supabase: SupabaseClient,
  bucket = AVATARS_BASE_BUCKET,
): AvatarClient {
  return {
    async countByUserId(userId: string): Promise<AvatarQueryResult<number>> {
      const { count, error } = await supabase
        .from('avatars')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId);

      return {
        data: count ?? 0,
        error: error ? { message: error.message } : null,
      };
    },

    async listByUserId(userId: string): Promise<AvatarQueryResult<AvatarRecord[]>> {
      const { data, error } = await supabase
        .from('avatars')
        .select(AVATAR_COLUMNS)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .returns<AvatarRecord[]>();

      return {
        data: data ?? [],
        error: error ? { message: error.message } : null,
      };
    },

    async getById(userId: string, id: string): Promise<AvatarQueryResult<AvatarRecord>> {
      const { data, error } = await supabase
        .from('avatars')
        .select(AVATAR_COLUMNS)
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle<AvatarRecord>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },

    async insert(payload: AvatarInsertPayload): Promise<AvatarQueryResult<AvatarRecord>> {
      const { data, error } = await supabase
        .from('avatars')
        .insert(payload)
        .select(AVATAR_COLUMNS)
        .single<AvatarRecord>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },

    async updateById(
      userId: string,
      id: string,
      patch: AvatarUpdatePayload,
    ): Promise<AvatarQueryResult<AvatarRecord>> {
      const { data, error } = await supabase
        .from('avatars')
        .update(patch)
        .eq('id', id)
        .eq('user_id', userId)
        .select(AVATAR_COLUMNS)
        .maybeSingle<AvatarRecord>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },

    async deleteById(userId: string, id: string): Promise<AvatarQueryResult<boolean>> {
      const { count, error } = await supabase
        .from('avatars')
        .delete({ count: 'exact' })
        .eq('id', id)
        .eq('user_id', userId);

      return {
        data: (count ?? 0) > 0,
        error: error ? { message: error.message } : null,
      };
    },

    async createPreviewSignedUrl(
      previewPath: string,
      expiresInSeconds: number,
    ): Promise<string | null> {
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(previewPath, expiresInSeconds);

      if (error || !data?.signedUrl) {
        logger.warn(
          { previewPath, err: error?.message ?? 'missing signedUrl' },
          'Failed to create avatar preview signed URL; using placeholder fallback',
        );
        return null;
      }

      return data.signedUrl;
    },
  };
}

async function resolvePreviewUrl(
  client: AvatarClient,
  manifest: AvatarManifest,
  assetKey: string,
): Promise<{ previewImagePath: string; imageUrl: string | null; isPlaceholder: boolean }> {
  const entry = manifest.assets.find((a) => a.key === assetKey);
  const previewImagePath = getPreviewPath(assetKey);

  if (!entry || entry.isPlaceholder) {
    return { previewImagePath, imageUrl: null, isPlaceholder: true };
  }

  const signedUrl = await client.createPreviewSignedUrl(
    previewImagePath,
    PREVIEW_URL_EXPIRES_SECONDS,
  );
  if (!signedUrl) {
    return { previewImagePath, imageUrl: null, isPlaceholder: true };
  }

  return { previewImagePath, imageUrl: signedUrl, isPlaceholder: false };
}

async function attachPreview(
  client: AvatarClient,
  manifest: AvatarManifest,
  record: AvatarRecord,
): Promise<AvatarWithPreview> {
  const preview = await resolvePreviewUrl(client, manifest, record.base_asset_key);
  return {
    ...record,
    preview_image_path: preview.previewImagePath,
    imageUrl: preview.imageUrl,
    isPlaceholder: preview.isPlaceholder,
  };
}

export async function previewAvatar(
  client: AvatarClient,
  manifest: AvatarManifest,
  input: {
    gender: AvatarGender;
    bodyType: string;
    skinTone: string;
    hairStyle?: string;
    hairColor?: string;
  },
): Promise<AvatarPreviewResponse> {
  const { asset, fallbackTier } = resolveBaseAsset(manifest, input);
  const preview = await resolvePreviewUrl(client, manifest, asset.key);

  return {
    assetKey: asset.key,
    baseImagePath: asset.file,
    previewImagePath: preview.previewImagePath,
    imageUrl: preview.imageUrl,
    isPlaceholder: preview.isPlaceholder,
    fallbackTier,
  };
}

export async function createAvatar(
  client: AvatarClient,
  manifest: AvatarManifest,
  userId: string,
  input: AvatarCreateInput,
): Promise<AvatarWithPreview> {
  const { data: existingCount, error: countError } = await client.countByUserId(userId);
  if (countError || existingCount === null) {
    throw new Error(`Failed to count avatars: ${countError?.message ?? 'unknown'}`);
  }

  if (existingCount >= MAX_AVATARS_PER_USER) {
    throw new AvatarLimitError();
  }

  const hairStyle = input.hairStyle ?? manifest.defaults.hairStyle;
  const hairColor = input.hairColor ?? manifest.defaults.hairColor;
  const { asset } = resolveBaseAsset(manifest, {
    gender: input.gender,
    bodyType: input.bodyType,
    skinTone: input.skinTone,
    hairStyle,
    hairColor,
  });

  const { data, error } = await client.insert({
    user_id: userId,
    gender: input.gender,
    height_cm: input.heightCm,
    weight_kg: input.weightKg,
    chest_cm: input.chestCm ?? null,
    waist_cm: input.waistCm ?? null,
    hips_cm: input.hipsCm ?? null,
    body_type: input.bodyType,
    skin_tone: input.skinTone,
    hair_style: hairStyle,
    hair_color: hairColor,
    base_asset_key: asset.key,
    base_image_path: asset.file,
  });

  if (error || !data) {
    throw new Error(`Failed to create avatar: ${error?.message ?? 'no row returned'}`);
  }

  return attachPreview(client, manifest, data);
}

export async function listAvatars(
  client: AvatarClient,
  manifest: AvatarManifest,
  userId: string,
): Promise<AvatarWithPreview[]> {
  const { data, error } = await client.listByUserId(userId);
  if (error || !data) {
    throw new Error(`Failed to list avatars: ${error?.message ?? 'unknown'}`);
  }

  return Promise.all(data.map((record) => attachPreview(client, manifest, record)));
}

export async function getAvatar(
  client: AvatarClient,
  manifest: AvatarManifest,
  userId: string,
  id: string,
): Promise<AvatarWithPreview | null> {
  const { data, error } = await client.getById(userId, id);
  if (error) {
    throw new Error(`Failed to load avatar: ${error.message}`);
  }
  if (!data) {
    return null;
  }

  return attachPreview(client, manifest, data);
}

export async function updateAvatar(
  client: AvatarClient,
  manifest: AvatarManifest,
  userId: string,
  id: string,
  input: AvatarUpdateInput,
): Promise<AvatarWithPreview | null> {
  const { data: existing, error: fetchError } = await client.getById(userId, id);
  if (fetchError) {
    throw new Error(`Failed to load avatar: ${fetchError.message}`);
  }
  if (!existing) {
    return null;
  }

  const nextGender = input.gender ?? existing.gender;
  const nextBodyType = input.bodyType ?? existing.body_type;
  const nextSkinTone = input.skinTone ?? existing.skin_tone;
  const nextHairStyle = input.hairStyle ?? existing.hair_style;
  const nextHairColor = input.hairColor ?? existing.hair_color;

  const appearanceChanged =
    input.gender !== undefined ||
    input.bodyType !== undefined ||
    input.skinTone !== undefined ||
    input.hairStyle !== undefined ||
    input.hairColor !== undefined;

  const patch: AvatarUpdatePayload = {};
  if (input.gender !== undefined) patch.gender = input.gender;
  if (input.bodyType !== undefined) patch.body_type = input.bodyType;
  if (input.skinTone !== undefined) patch.skin_tone = input.skinTone;
  if (input.hairStyle !== undefined) patch.hair_style = input.hairStyle;
  if (input.hairColor !== undefined) patch.hair_color = input.hairColor;
  if (input.heightCm !== undefined) patch.height_cm = input.heightCm;
  if (input.weightKg !== undefined) patch.weight_kg = input.weightKg;
  if (input.chestCm !== undefined) patch.chest_cm = input.chestCm;
  if (input.waistCm !== undefined) patch.waist_cm = input.waistCm;
  if (input.hipsCm !== undefined) patch.hips_cm = input.hipsCm;

  if (appearanceChanged) {
    const { asset } = resolveBaseAsset(manifest, {
      gender: nextGender,
      bodyType: nextBodyType,
      skinTone: nextSkinTone,
      hairStyle: nextHairStyle,
      hairColor: nextHairColor,
    });
    patch.base_asset_key = asset.key;
    patch.base_image_path = asset.file;
  }

  const { data: updated, error: updateError } = await client.updateById(userId, id, patch);
  if (updateError) {
    throw new Error(`Failed to update avatar: ${updateError.message}`);
  }
  if (!updated) {
    return null;
  }

  return attachPreview(client, manifest, updated);
}

export async function deleteAvatar(
  client: AvatarClient,
  userId: string,
  id: string,
): Promise<boolean> {
  const { data, error } = await client.deleteById(userId, id);
  if (error) {
    throw new Error(`Failed to delete avatar: ${error.message}`);
  }
  return Boolean(data);
}
