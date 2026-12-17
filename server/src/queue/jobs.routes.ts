import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { RenderEvent, RenderJobSnapshot } from '@tryon/shared';
import { logger } from '../lib/logger.js';
import type { RenderRedisStore } from './render.events.js';
import type { StoredRenderEvent, StoredRenderJobState } from './render.types.js';

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 15000;
export const MAX_CONCURRENT_SSE_PER_USER = 3;
export const MAX_CONCURRENT_SSE_GLOBAL = 100;

export type ResultUrlSigner = (userId: string, imagePath: string) => Promise<string | null>;

export interface JobsRouterOptions {
  renderStore: RenderRedisStore;
  signResultUrl: ResultUrlSigner;
  heartbeatIntervalMs?: number;
  maxSsePerUser?: number;
  maxSseGlobal?: number;
  enableRateLimit?: boolean;
}

const jobIdSchema = z.string().uuid();

function isTerminalEvent(event: StoredRenderEvent): boolean {
  return (
    event.type === 'job_done' || event.type === 'step_failed' || event.type === 'job_cancelled'
  );
}

async function toClientEvent(
  event: StoredRenderEvent,
  userId: string,
  signResultUrl: ResultUrlSigner,
): Promise<RenderEvent> {
  if (event.type === 'step_done') {
    const imageUrl = event.imagePath ? await signResultUrl(userId, event.imagePath) : null;
    return {
      seq: event.seq,
      type: 'step_done',
      index: event.index,
      slot: event.slot,
      imageUrl,
      cached: event.cached,
      ...(event.skipped !== undefined ? { skipped: event.skipped } : {}),
      ...(event.message !== undefined ? { message: event.message } : {}),
    };
  }

  if (event.type === 'job_done') {
    const imageUrl = event.imagePath ? await signResultUrl(userId, event.imagePath) : null;
    return {
      seq: event.seq,
      type: 'job_done',
      imageUrl,
    };
  }

  return event;
}

async function toClientSnapshot(
  state: StoredRenderJobState,
  userId: string,
  signResultUrl: ResultUrlSigner,
): Promise<RenderJobSnapshot> {
  const steps = await Promise.all(
    state.steps.map(async (s) => ({
      index: s.index,
      slot: s.slot,
      kind: s.kind,
      productId: s.productId,
      cacheKey: s.cacheKey,
      status: s.status,
      cached: s.cached,
      ...(s.skipped !== undefined ? { skipped: s.skipped } : {}),
      ...(s.message !== undefined ? { message: s.message } : {}),
      imageUrl: s.imagePath ? await signResultUrl(userId, s.imagePath) : null,
      ...(s.error !== undefined ? { error: s.error } : {}),
    })),
  );

  const finalImageUrl = state.finalImagePath
    ? await signResultUrl(userId, state.finalImagePath)
    : null;

  return {
    jobId: state.jobId,
    outfitId: state.outfitId,
    status: state.status,
    totalSteps: state.totalSteps,
    steps,
    finalImageUrl,
    ...(state.error !== undefined ? { error: state.error } : {}),
    lastSeq: state.lastSeq,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
  };
}

function parseSinceSeq(req: Request): number | null {
  const rawSince =
    typeof req.query.since === 'string' ? req.query.since : req.header('last-event-id');
  if (rawSince === undefined || rawSince.trim() === '') {
    return 0;
  }
  const parsed = Number(rawSince);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

export function createJobsRouter(options: JobsRouterOptions): Router {
  const router = Router();
  const heartbeatMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const maxPerUser = options.maxSsePerUser ?? MAX_CONCURRENT_SSE_PER_USER;
  const maxGlobal = options.maxSseGlobal ?? MAX_CONCURRENT_SSE_GLOBAL;

  const userStreamCounts = new Map<string, number>();
  let globalStreamCount = 0;

  if (options.enableRateLimit !== false) {
    router.use(
      '/:jobId/events',
      rateLimit({
        windowMs: 60 * 1000,
        limit: 30,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: 'Too many stream requests, please try again shortly' },
      }),
    );
    router.use(
      '/:jobId',
      rateLimit({
        windowMs: 60 * 1000,
        limit: 120,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: 'Too many requests, please try again shortly' },
      }),
    );
  }

  router.get('/:jobId', async (req: Request, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const idParsed = jobIdSchema.safeParse(req.params.jobId);
    if (!idParsed.success) {
      res.status(400).json({ error: 'Invalid job id' });
      return;
    }

    try {
      const state = await options.renderStore.getJobState(idParsed.data);
      if (!state || state.userId !== req.user.id) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }

      const snapshot = await toClientSnapshot(state, req.user.id, options.signResultUrl);
      res.status(200).json({ job: snapshot });
    } catch (err) {
      logger.error(
        { userId: req.user.id, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to read job snapshot',
      );
      res.status(503).json({ error: 'Render status service unavailable' });
    }
  });

  router.get('/:jobId/events', async (req: Request, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const userId = req.user.id;

    const idParsed = jobIdSchema.safeParse(req.params.jobId);
    if (!idParsed.success) {
      res.status(400).json({ error: 'Invalid job id' });
      return;
    }
    const jobId = idParsed.data;

    const sinceSeq = parseSinceSeq(req);
    if (sinceSeq === null) {
      res.status(400).json({ error: 'Invalid since sequence parameter' });
      return;
    }

    let initialState: StoredRenderJobState | null;
    try {
      initialState = await options.renderStore.getJobState(jobId);
    } catch (err) {
      logger.error(
        { userId, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to check job ownership before SSE stream',
      );
      res.status(503).json({ error: 'Render stream service unavailable' });
      return;
    }

    if (!initialState || initialState.userId !== userId) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const currentUserStreams = userStreamCounts.get(userId) ?? 0;
    if (currentUserStreams >= maxPerUser) {
      res.status(429).json({ error: 'Too many active progress streams for your account' });
      return;
    }
    if (globalStreamCount >= maxGlobal) {
      res.status(503).json({ error: 'Stream capacity reached, please try again shortly' });
      return;
    }

    userStreamCounts.set(userId, currentUserStreams + 1);
    globalStreamCount += 1;

    let cleanedUp = false;
    const timers: { heartbeat?: NodeJS.Timeout } = {};
    let unsubscribe: (() => Promise<void>) | null = null;
    let replayFinished = false;
    let lastDeliveredSeq = sinceSeq;
    const liveBuffer: StoredRenderEvent[] = [];

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;

      if (timers.heartbeat) {
        clearInterval(timers.heartbeat);
      }

      const prev = userStreamCounts.get(userId) ?? 1;
      if (prev <= 1) {
        userStreamCounts.delete(userId);
      } else {
        userStreamCounts.set(userId, prev - 1);
      }
      globalStreamCount = Math.max(0, globalStreamCount - 1);

      if (unsubscribe) {
        const unsub = unsubscribe;
        unsubscribe = null;
        void unsub();
      }

      if (!res.writableEnded) {
        res.end();
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);

    const writeEvent = async (rawEvent: StoredRenderEvent) => {
      if (cleanedUp || rawEvent.seq <= lastDeliveredSeq) {
        return;
      }
      lastDeliveredSeq = rawEvent.seq;
      const clientEvent = await toClientEvent(rawEvent, userId, options.signResultUrl);
      if (cleanedUp || res.writableEnded) {
        return;
      }
      res.write(`id: ${clientEvent.seq}\ndata: ${JSON.stringify(clientEvent)}\n\n`);
      if (isTerminalEvent(rawEvent)) {
        cleanup();
      }
    };

    // Subscribe FIRST before reading snapshot so no events between subscribe and replay are lost.
    try {
      unsubscribe = await options.renderStore.subscribeJobEvents(jobId, (event) => {
        if (cleanedUp) return;
        if (!replayFinished) {
          liveBuffer.push(event);
          return;
        }
        void writeEvent(event);
      });
    } catch (err) {
      cleanup();
      if (!res.headersSent) {
        res.status(503).json({ error: 'Render stream service unavailable' });
      }
      logger.error(
        { userId, jobId, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to subscribe to Redis SSE channel',
      );
      return;
    }

    if (cleanedUp) {
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    timers.heartbeat = setInterval(() => {
      if (!cleanedUp && !res.writableEnded) {
        res.write(': heartbeat\n\n');
      }
    }, heartbeatMs);

    try {
      const latestState = await options.renderStore.getJobState(jobId);
      if (!latestState || latestState.userId !== userId) {
        cleanup();
        return;
      }

      for (const storedEvent of latestState.events) {
        if (storedEvent.seq > lastDeliveredSeq) {
          await writeEvent(storedEvent);
        }
        if (cleanedUp) return;
      }

      replayFinished = true;

      for (const buffered of liveBuffer) {
        if (buffered.seq > lastDeliveredSeq) {
          await writeEvent(buffered);
        }
        if (cleanedUp) return;
      }
      liveBuffer.length = 0;
    } catch (err) {
      logger.error(
        { userId, jobId, err: err instanceof Error ? err.message : 'unknown' },
        'Error replaying SSE events',
      );
      cleanup();
    }
  });

  return router;
}
