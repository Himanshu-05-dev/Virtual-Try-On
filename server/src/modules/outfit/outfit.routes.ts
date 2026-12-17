import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { logger } from '../../lib/logger.js';
import type { AvatarClient, AvatarManifest } from '../avatar/index.js';
import type { ProductClient } from '../products/index.js';
import type { TryOnProviderName } from '../tryon/index.js';
import { DailyLimitReachedError, type UsageClient } from '../users/index.js';
import type { RenderQueueClient, RenderRedisStore } from '../../queue/index.js';
import {
  createOutfitBodySchema,
  outfitIdParamSchema,
  setSlotBodySchema,
  slotParamSchema,
} from './outfit.schemas.js';
import {
  OutfitHttpError,
  createOutfit,
  getOutfit,
  listOutfits,
  removeOutfitSlot,
  requestOutfitRender,
  setOutfitSlot,
  type OutfitClient,
} from './outfit.service.js';

export interface OutfitRouterOptions {
  createOutfitClient: (accessToken: string) => OutfitClient;
  createAvatarClient: (accessToken: string) => AvatarClient;
  createProductClient: (accessToken: string) => ProductClient;
  usageClient: UsageClient;
  avatarManifest: AvatarManifest;
  providerName: TryOnProviderName;
  dailyLimit: number;
  maxClothingItems: number;
  isTryonEnabled: () => boolean;
  renderStore: RenderRedisStore;
  renderQueue: RenderQueueClient;
  enableRateLimit?: boolean;
}

export function createOutfitRouter(options: OutfitRouterOptions): Router {
  const router = Router();

  if (options.enableRateLimit !== false) {
    router.use(
      '/:id/render',
      rateLimit({
        windowMs: 60 * 1000,
        limit: 20,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: 'Too many render requests, please try again shortly' },
      }),
    );
    router.use(
      rateLimit({
        windowMs: 60 * 1000,
        limit: 120,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: 'Too many requests, please try again shortly' },
      }),
    );
  }

  const getContext = (req: Request, res: Response) => {
    if (!req.user || !req.accessToken) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    return {
      userId: req.user.id,
      outfitClient: options.createOutfitClient(req.accessToken),
      avatarClient: options.createAvatarClient(req.accessToken),
      productClient: options.createProductClient(req.accessToken),
    };
  };

  const handleError = (res: Response, userId: string, err: unknown, logMsg: string) => {
    if (err instanceof OutfitHttpError) {
      res.status(err.status).json({
        error: err.message,
        ...(err.code ? { code: err.code } : {}),
      });
      return;
    }
    if (err instanceof DailyLimitReachedError) {
      res.status(429).json({
        error: err.message,
        code: err.code,
        limit: err.limit,
        used: err.used,
        resetsAt: err.resetsAt,
      });
      return;
    }
    logger.error({ userId, err: err instanceof Error ? err.message : 'unknown' }, logMsg);
    res.status(500).json({ error: 'Internal server error' });
  };

  router.get('/', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    try {
      const outfits = await listOutfits(ctx.outfitClient, ctx.userId);
      res.status(200).json({ outfits });
    } catch (err) {
      handleError(res, ctx.userId, err, 'Failed to list outfits');
    }
  });

  router.post('/', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const parsed = createOutfitBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid avatarId' });
      return;
    }

    try {
      const outfit = await createOutfit(
        ctx.outfitClient,
        ctx.avatarClient,
        options.avatarManifest,
        ctx.userId,
        parsed.data.avatarId,
      );
      res.status(201).json({ outfit });
    } catch (err) {
      handleError(res, ctx.userId, err, 'Failed to create outfit');
    }
  });

  router.get('/:id', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const idParsed = outfitIdParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'Invalid outfit id' });
      return;
    }

    try {
      const outfit = await getOutfit(ctx.outfitClient, ctx.userId, idParsed.data);
      if (!outfit) {
        res.status(404).json({ error: 'Outfit not found' });
        return;
      }
      res.status(200).json({ outfit });
    } catch (err) {
      handleError(res, ctx.userId, err, 'Failed to fetch outfit');
    }
  });

  router.put('/:id/slots/:slot', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const idParsed = outfitIdParamSchema.safeParse(req.params.id);
    const slotParsed = slotParamSchema.safeParse(req.params.slot);
    const bodyParsed = setSlotBodySchema.safeParse(req.body);

    if (!idParsed.success || !slotParsed.success || !bodyParsed.success) {
      res.status(400).json({ error: 'Invalid outfit slot request' });
      return;
    }

    try {
      const outfit = await setOutfitSlot(
        ctx.outfitClient,
        ctx.productClient,
        ctx.userId,
        idParsed.data,
        slotParsed.data,
        bodyParsed.data.productId,
        options.maxClothingItems,
      );
      res.status(200).json({ outfit });
    } catch (err) {
      handleError(res, ctx.userId, err, 'Failed to set outfit slot');
    }
  });

  router.delete('/:id/slots/:slot', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const idParsed = outfitIdParamSchema.safeParse(req.params.id);
    const slotParsed = slotParamSchema.safeParse(req.params.slot);

    if (!idParsed.success || !slotParsed.success) {
      res.status(400).json({ error: 'Invalid outfit slot request' });
      return;
    }

    try {
      const outfit = await removeOutfitSlot(
        ctx.outfitClient,
        ctx.userId,
        idParsed.data,
        slotParsed.data,
      );
      res.status(200).json({ outfit });
    } catch (err) {
      handleError(res, ctx.userId, err, 'Failed to remove outfit slot');
    }
  });

  router.post('/:id/render', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const idParsed = outfitIdParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'Invalid outfit id' });
      return;
    }

    try {
      const result = await requestOutfitRender({
        userId: ctx.userId,
        outfitId: idParsed.data,
        outfitClient: ctx.outfitClient,
        avatarClient: ctx.avatarClient,
        productClient: ctx.productClient,
        usageClient: options.usageClient,
        avatarManifest: options.avatarManifest,
        providerName: options.providerName,
        dailyLimit: options.dailyLimit,
        maxClothingItems: options.maxClothingItems,
        isTryonEnabled: options.isTryonEnabled,
        renderStore: options.renderStore,
        renderQueue: options.renderQueue,
      });
      res.status(202).json(result);
    } catch (err) {
      handleError(res, ctx.userId, err, 'Failed to enqueue outfit render');
    }
  });

  return router;
}
