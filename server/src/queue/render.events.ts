import type { Redis } from 'ioredis';
import { logger } from '../lib/logger.js';
import type {
  ActiveOutfitRender,
  RenderJobData,
  StoredRenderEvent,
  StoredRenderEventPayload,
  StoredRenderJobState,
} from './render.types.js';

const JOB_STATE_TTL_SECONDS = 24 * 60 * 60;
const ACTIVE_RENDER_TTL_SECONDS = 60 * 60;

export function jobStateKey(jobId: string): string {
  return `tryon:job-state:${jobId}`;
}

export function activeRenderKey(outfitId: string): string {
  return `tryon:outfit-active:${outfitId}`;
}

export function jobEventsChannel(jobId: string): string {
  return `tryon:job-events:${jobId}`;
}

export interface RenderRedisStore {
  getJobState(jobId: string): Promise<StoredRenderJobState | null>;
  setJobState(state: StoredRenderJobState): Promise<void>;
  getActiveRender(outfitId: string): Promise<ActiveOutfitRender | null>;
  setActiveRender(outfitId: string, active: ActiveOutfitRender): Promise<void>;
  clearActiveRenderIfMatch(outfitId: string, jobId: string): Promise<void>;
  publishJobEvent(jobId: string, event: StoredRenderEvent): Promise<void>;
  subscribeJobEvents(
    jobId: string,
    onEvent: (event: StoredRenderEvent) => void,
  ): Promise<() => Promise<void>>;
}

export function createInitialJobState(job: RenderJobData): StoredRenderJobState {
  const now = new Date().toISOString();
  return {
    jobId: job.jobId,
    userId: job.userId,
    outfitId: job.outfitId,
    status: 'queued',
    totalSteps: job.steps.length,
    steps: job.steps.map((s) => ({
      index: s.index,
      slot: s.slot,
      kind: s.kind,
      productId: s.productId,
      cacheKey: s.cacheKey,
      status: 'pending',
      cached: false,
      imagePath: null,
    })),
    finalImagePath: null,
    events: [],
    lastSeq: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function applyEventToState(
  state: StoredRenderJobState,
  payload: StoredRenderEventPayload,
): { nextState: StoredRenderJobState; event: StoredRenderEvent } {
  const seq = state.lastSeq + 1;
  const event = { ...payload, seq } as StoredRenderEvent;
  const now = new Date().toISOString();

  const steps = state.steps.map((s) => ({ ...s }));
  let status = state.status;
  let finalImagePath = state.finalImagePath;
  let error = state.error;

  switch (event.type) {
    case 'job_started':
      status = 'running';
      break;
    case 'step_started': {
      status = 'running';
      const step = steps.find((s) => s.index === event.index);
      if (step) {
        step.status = 'running';
      }
      break;
    }
    case 'step_done': {
      const step = steps.find((s) => s.index === event.index);
      if (step) {
        step.status = 'done';
        step.cached = event.cached;
        step.skipped = event.skipped;
        step.message = event.message;
        step.imagePath = event.imagePath;
      }
      break;
    }
    case 'step_failed': {
      status = 'failed';
      error = event.message;
      const step = steps.find((s) => s.index === event.index);
      if (step) {
        step.status = 'failed';
        step.error = event.message;
      }
      break;
    }
    case 'job_done':
      status = 'done';
      finalImagePath = event.imagePath;
      break;
    case 'job_cancelled':
      status = 'cancelled';
      error = event.message;
      break;
  }

  const nextState: StoredRenderJobState = {
    ...state,
    status,
    steps,
    finalImagePath,
    error,
    events: [...state.events, event],
    lastSeq: seq,
    updatedAt: now,
  };

  return { nextState, event };
}

export async function emitJobEvent(
  store: RenderRedisStore,
  jobId: string,
  payload: StoredRenderEventPayload,
): Promise<StoredRenderEvent | null> {
  const current = await store.getJobState(jobId);
  if (!current) {
    return null;
  }

  const { nextState, event } = applyEventToState(current, payload);
  await store.setJobState(nextState);
  await store.publishJobEvent(jobId, event);
  return event;
}

export function createRedisRenderStore(redis: Redis): RenderRedisStore {
  return {
    async getJobState(jobId: string): Promise<StoredRenderJobState | null> {
      const raw = await redis.get(jobStateKey(jobId));
      if (!raw) return null;
      return JSON.parse(raw) as StoredRenderJobState;
    },

    async setJobState(state: StoredRenderJobState): Promise<void> {
      await redis.set(jobStateKey(state.jobId), JSON.stringify(state), 'EX', JOB_STATE_TTL_SECONDS);
    },

    async getActiveRender(outfitId: string): Promise<ActiveOutfitRender | null> {
      const raw = await redis.get(activeRenderKey(outfitId));
      if (!raw) return null;
      return JSON.parse(raw) as ActiveOutfitRender;
    },

    async setActiveRender(outfitId: string, active: ActiveOutfitRender): Promise<void> {
      await redis.set(
        activeRenderKey(outfitId),
        JSON.stringify(active),
        'EX',
        ACTIVE_RENDER_TTL_SECONDS,
      );
    },

    async clearActiveRenderIfMatch(outfitId: string, jobId: string): Promise<void> {
      const current = await this.getActiveRender(outfitId);
      if (current && current.jobId === jobId) {
        await redis.del(activeRenderKey(outfitId));
      }
    },

    async publishJobEvent(jobId: string, event: StoredRenderEvent): Promise<void> {
      await redis.publish(jobEventsChannel(jobId), JSON.stringify(event));
    },

    async subscribeJobEvents(
      jobId: string,
      onEvent: (event: StoredRenderEvent) => void,
    ): Promise<() => Promise<void>> {
      const sub = redis.duplicate();
      const channel = jobEventsChannel(jobId);
      let closed = false;

      sub.on('error', (err) => {
        logger.warn({ jobId, err: err.message }, 'Redis SSE subscriber error');
      });

      const handleMessage = (msgChannel: string, message: string) => {
        if (msgChannel !== channel || closed) return;
        try {
          const parsed = JSON.parse(message) as StoredRenderEvent;
          onEvent(parsed);
        } catch (err) {
          logger.warn(
            { jobId, err: err instanceof Error ? err.message : 'parse error' },
            'Failed to parse pub/sub render event',
          );
        }
      };

      sub.on('message', handleMessage);
      await sub.subscribe(channel);

      return async () => {
        if (closed) return;
        closed = true;
        sub.off('message', handleMessage);
        await sub.unsubscribe(channel).catch(() => undefined);
        await sub.quit().catch(() => {
          sub.disconnect();
        });
      };
    },
  };
}
