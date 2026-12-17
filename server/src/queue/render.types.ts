import type { OutfitStepKind, RenderJobStatus, SlotName } from '@tryon/shared';
import type { TryOnProviderName } from '../modules/tryon/index.js';

export interface RenderJobStep {
  index: number;
  slot: SlotName;
  kind: OutfitStepKind;
  productId: string;
  productImagePath: string;
  cacheKey: string;
}

export interface RenderJobData {
  jobId: string;
  userId: string;
  outfitId: string;
  avatarId: string;
  avatarAssetKey: string;
  avatarBaseImagePath: string;
  providerName: TryOnProviderName;
  renderSignature: string;
  steps: RenderJobStep[];
}

export type StoredRenderEvent =
  | { seq: number; type: 'job_started'; total: number }
  | { seq: number; type: 'step_started'; index: number; slot: SlotName }
  | {
      seq: number;
      type: 'step_done';
      index: number;
      slot: SlotName;
      imagePath: string | null;
      cached: boolean;
      skipped?: boolean;
      message?: string;
    }
  | {
      seq: number;
      type: 'step_failed';
      index: number;
      slot: SlotName;
      code: string;
      retryable: boolean;
      message: string;
    }
  | { seq: number; type: 'job_done'; imagePath: string | null }
  | { seq: number; type: 'job_cancelled'; message: string };

export type StoredRenderEventPayload =
  | { type: 'job_started'; total: number }
  | { type: 'step_started'; index: number; slot: SlotName }
  | {
      type: 'step_done';
      index: number;
      slot: SlotName;
      imagePath: string | null;
      cached: boolean;
      skipped?: boolean;
      message?: string;
    }
  | {
      type: 'step_failed';
      index: number;
      slot: SlotName;
      code: string;
      retryable: boolean;
      message: string;
    }
  | { type: 'job_done'; imagePath: string | null }
  | { type: 'job_cancelled'; message: string };

export interface StoredRenderStepSnapshot {
  index: number;
  slot: SlotName;
  kind: OutfitStepKind;
  productId: string;
  cacheKey: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  cached: boolean;
  skipped?: boolean;
  message?: string;
  imagePath: string | null;
  error?: string;
}

export interface StoredRenderJobState {
  jobId: string;
  userId: string;
  outfitId: string;
  status: RenderJobStatus;
  totalSteps: number;
  steps: StoredRenderStepSnapshot[];
  finalImagePath: string | null;
  error?: string;
  events: StoredRenderEvent[];
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface ActiveOutfitRender {
  jobId: string;
  renderSignature: string;
  status: 'queued' | 'running';
}
