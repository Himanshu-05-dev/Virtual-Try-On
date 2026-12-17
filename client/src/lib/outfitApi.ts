import type {
  OutfitRecord,
  ProductSummary,
  RenderEvent,
  RenderJobResponse,
  RenderJobSnapshot,
  SlotName,
} from '@tryon/shared';
import { API_URL, ApiError, apiFetch } from './api';
import { supabase } from './supabase';

export async function fetchProducts(): Promise<ProductSummary[]> {
  const res = await apiFetch<{ products: ProductSummary[] }>('/api/products');
  return res.products;
}

export async function fetchOutfits(): Promise<OutfitRecord[]> {
  const res = await apiFetch<{ outfits: OutfitRecord[] }>('/api/outfits');
  return res.outfits;
}

export async function createOutfit(avatarId: string): Promise<OutfitRecord> {
  const res = await apiFetch<{ outfit: OutfitRecord }>('/api/outfits', {
    method: 'POST',
    body: JSON.stringify({ avatarId }),
  });
  return res.outfit;
}

export async function setOutfitSlot(
  outfitId: string,
  slot: SlotName,
  productId: string,
): Promise<OutfitRecord> {
  const res = await apiFetch<{ outfit: OutfitRecord }>(`/api/outfits/${outfitId}/slots/${slot}`, {
    method: 'PUT',
    body: JSON.stringify({ productId }),
  });
  return res.outfit;
}

export async function removeOutfitSlot(outfitId: string, slot: SlotName): Promise<OutfitRecord> {
  const res = await apiFetch<{ outfit: OutfitRecord }>(`/api/outfits/${outfitId}/slots/${slot}`, {
    method: 'DELETE',
  });
  return res.outfit;
}

export async function renderOutfit(outfitId: string): Promise<RenderJobResponse> {
  return apiFetch<RenderJobResponse>(`/api/outfits/${outfitId}/render`, {
    method: 'POST',
  });
}

export async function fetchJobSnapshot(jobId: string): Promise<RenderJobSnapshot> {
  const res = await apiFetch<{ job: RenderJobSnapshot }>(`/api/jobs/${jobId}`);
  return res.job;
}

export interface StreamJobEventsOptions {
  sinceSeq?: number;
  signal?: AbortSignal;
  onEvent: (event: RenderEvent) => void;
}

export async function streamJobEvents(
  jobId: string,
  options: StreamJobEventsOptions,
): Promise<void> {
  let lastSeq = options.sinceSeq ?? 0;

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    throw new ApiError('Not authenticated', 401);
  }

  const query = lastSeq > 0 ? `?since=${lastSeq}` : '';
  const response = await fetch(`${API_URL}/api/jobs/${jobId}/events${query}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      Accept: 'text/event-stream',
    },
    signal: options.signal,
  });

  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as {
      error?: string;
      code?: string;
    } | null;
    throw new ApiError(
      payload?.error ?? `SSE request failed with status ${response.status}`,
      response.status,
      payload?.code,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');

        const dataLines = frame
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart());

        if (dataLines.length === 0) {
          continue;
        }

        const parsed = JSON.parse(dataLines.join('\n')) as RenderEvent;
        if (parsed.seq <= lastSeq) {
          continue;
        }
        lastSeq = parsed.seq;
        options.onEvent(parsed);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
