import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { logger } from '../../lib/logger.js';
import { createAvatarSchemas, suggestBodyType } from './avatar.schemas.js';
import {
  AvatarLimitError,
  createAvatar,
  deleteAvatar,
  getAvatar,
  listAvatars,
  previewAvatar,
  updateAvatar,
  type AvatarClient,
} from './avatar.service.js';
import { getCatalog, type AvatarManifest } from './manifest.js';

export interface AvatarRouterOptions {
  manifest: AvatarManifest;
  createAvatarClient: (accessToken: string) => AvatarClient;
  enableRateLimit?: boolean;
}

export function createAvatarRouter(options: AvatarRouterOptions): Router {
  const router = Router();
  const schemas = createAvatarSchemas(options.manifest);
  const catalog = getCatalog(options.manifest);

  const readRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again shortly' },
  });

  if (options.enableRateLimit !== false) {
    router.use('/catalog', readRateLimiter);
    router.use('/preview', readRateLimiter);
  }

  const getContext = (req: Request, res: Response) => {
    if (!req.user || !req.accessToken) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    return {
      userId: req.user.id,
      client: options.createAvatarClient(req.accessToken),
    };
  };

  router.get('/catalog', (_req, res) => {
    res.status(200).json(catalog);
  });

  router.get('/preview', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const parsed = schemas.previewQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid preview parameters' });
      return;
    }

    try {
      const preview = await previewAvatar(ctx.client, options.manifest, {
        gender: parsed.data.gender,
        bodyType: parsed.data.bodyType,
        skinTone: parsed.data.skinTone,
        hairStyle: parsed.data.hairStyle,
        hairColor: parsed.data.hairColor,
      });

      const suggestedBodyType =
        parsed.data.heightCm !== undefined && parsed.data.weightKg !== undefined
          ? suggestBodyType(parsed.data.heightCm, parsed.data.weightKg, schemas.availableBodyTypes)
          : undefined;

      res.status(200).json({
        ...preview,
        ...(suggestedBodyType ? { suggestedBodyType } : {}),
      });
    } catch (err) {
      logger.error(
        { userId: ctx.userId, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to preview avatar',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    try {
      const avatars = await listAvatars(ctx.client, options.manifest, ctx.userId);
      res.status(200).json({ avatars });
    } catch (err) {
      logger.error(
        { userId: ctx.userId, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to list avatars',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const parsed = schemas.createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid avatar input',
      });
      return;
    }

    try {
      const avatar = await createAvatar(ctx.client, options.manifest, ctx.userId, parsed.data);
      logger.info(
        { userId: ctx.userId, avatarId: avatar.id, baseAssetKey: avatar.base_asset_key },
        'Avatar created',
      );
      res.status(201).json({ avatar });
    } catch (err) {
      if (err instanceof AvatarLimitError) {
        res.status(409).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        { userId: ctx.userId, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to create avatar',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/:id', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const idResult = schemas.idParamSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(400).json({ error: 'Invalid avatar id' });
      return;
    }

    try {
      const avatar = await getAvatar(ctx.client, options.manifest, ctx.userId, idResult.data);
      if (!avatar) {
        res.status(404).json({ error: 'Avatar not found' });
        return;
      }
      res.status(200).json({ avatar });
    } catch (err) {
      logger.error(
        { userId: ctx.userId, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to fetch avatar',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.patch('/:id', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const idResult = schemas.idParamSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(400).json({ error: 'Invalid avatar id' });
      return;
    }

    const parsed = schemas.updateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid avatar update input',
      });
      return;
    }

    try {
      const avatar = await updateAvatar(
        ctx.client,
        options.manifest,
        ctx.userId,
        idResult.data,
        parsed.data,
      );
      if (!avatar) {
        res.status(404).json({ error: 'Avatar not found' });
        return;
      }
      logger.info(
        { userId: ctx.userId, avatarId: avatar.id, baseAssetKey: avatar.base_asset_key },
        'Avatar updated',
      );
      res.status(200).json({ avatar });
    } catch (err) {
      logger.error(
        { userId: ctx.userId, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to update avatar',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.delete('/:id', async (req, res) => {
    const ctx = getContext(req, res);
    if (!ctx) return;

    const idResult = schemas.idParamSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(400).json({ error: 'Invalid avatar id' });
      return;
    }

    try {
      const deleted = await deleteAvatar(ctx.client, ctx.userId, idResult.data);
      if (!deleted) {
        res.status(404).json({ error: 'Avatar not found' });
        return;
      }
      logger.info({ userId: ctx.userId, avatarId: idResult.data }, 'Avatar deleted');
      res.status(200).json({ deleted: true, id: idResult.data });
    } catch (err) {
      logger.error(
        { userId: ctx.userId, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to delete avatar',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}
