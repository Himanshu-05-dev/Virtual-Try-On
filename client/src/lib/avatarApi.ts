import type {
  AvatarCatalog,
  AvatarCreateInput,
  AvatarPreviewResponse,
  AvatarUpdateInput,
  AvatarWithPreview,
} from '@tryon/shared';
import { apiFetch } from './api';

const PREVIEW_CACHE_TTL_MS = 50 * 60 * 1000;

interface CachedPreviewEntry {
  value: AvatarPreviewResponse;
  expiresAt: number;
}

const previewCache = new Map<string, CachedPreviewEntry>();

function buildSelectionCacheKey(params: {
  gender: string;
  bodyType: string;
  skinTone: string;
  hairStyle?: string;
  hairColor?: string;
}): string {
  return [
    params.gender,
    params.bodyType,
    params.skinTone,
    params.hairStyle ?? '',
    params.hairColor ?? '',
  ].join('|');
}

export function clearAvatarPreviewCache(): void {
  previewCache.clear();
}

export async function fetchAvatarCatalog(): Promise<AvatarCatalog> {
  return apiFetch<AvatarCatalog>('/api/avatars/catalog');
}

export async function previewAvatarSelection(params: {
  gender: string;
  bodyType: string;
  skinTone: string;
  hairStyle?: string;
  hairColor?: string;
}): Promise<AvatarPreviewResponse> {
  const cacheKey = buildSelectionCacheKey(params);
  const now = Date.now();
  const cached = previewCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const search = new URLSearchParams({
    gender: params.gender,
    bodyType: params.bodyType,
    skinTone: params.skinTone,
  });
  if (params.hairStyle) search.set('hairStyle', params.hairStyle);
  if (params.hairColor) search.set('hairColor', params.hairColor);

  const response = await apiFetch<AvatarPreviewResponse>(
    `/api/avatars/preview?${search.toString()}`,
  );

  // Cache signed URLs (and placeholder fallback results) to avoid repeat fetches on toggled selections
  previewCache.set(cacheKey, {
    value: response,
    expiresAt: now + PREVIEW_CACHE_TTL_MS,
  });

  return response;
}

export async function listAvatars(): Promise<AvatarWithPreview[]> {
  const res = await apiFetch<{ avatars: AvatarWithPreview[] }>('/api/avatars');
  return res.avatars;
}

export async function getAvatar(id: string): Promise<AvatarWithPreview> {
  const res = await apiFetch<{ avatar: AvatarWithPreview }>(`/api/avatars/${id}`);
  return res.avatar;
}

export async function createAvatar(input: AvatarCreateInput): Promise<AvatarWithPreview> {
  const res = await apiFetch<{ avatar: AvatarWithPreview }>('/api/avatars', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.avatar;
}

export async function updateAvatar(
  id: string,
  input: AvatarUpdateInput,
): Promise<AvatarWithPreview> {
  const res = await apiFetch<{ avatar: AvatarWithPreview }>(`/api/avatars/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return res.avatar;
}

export async function deleteAvatar(id: string): Promise<void> {
  await apiFetch<{ deleted: boolean; id: string }>(`/api/avatars/${id}`, {
    method: 'DELETE',
  });
}
