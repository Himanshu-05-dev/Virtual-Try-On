import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import { z } from 'zod';
import type { HealthResponse, MeResponse } from '@tryon/shared';
import { getConfig } from './config.js';
import { logger } from './lib/logger.js';
import { checkRedisHealth, createBullMQConnection, createHealthRedisClient } from './lib/redis.js';
import {
  checkDbHealth,
  createSupabaseAdmin,
  createSupabaseAuthClient,
  createSupabaseUserClient,
  createUserScopedSignedUrl,
} from './lib/supabase.js';
import {
  createAuthRateLimiter,
  createRequireUser,
  createSupabaseTokenVerifier,
  type TokenVerifier,
} from './middleware/auth.js';
import {
  createAvatarRouter,
  createSupabaseAvatarClient,
  loadAvatarManifest,
  type AvatarClient,
  type AvatarManifest,
} from './modules/avatar/index.js';
import {
  createOutfitRouter,
  createSupabaseOutfitClient,
  type OutfitClient,
} from './modules/outfit/index.js';
import {
  createProductsRouter,
  createSupabaseProductClient,
  type ProductClient,
} from './modules/products/index.js';
import type { TryOnProviderName } from './modules/tryon/index.js';
import {
  acceptConsent,
  createRequireConsent,
  createSupabaseProfileClient,
  createSupabaseUsageClient,
  ensureProfile,
  hasValidConsent,
  type ProfileClient,
  type UsageClient,
} from './modules/users/index.js';
import {
  RESULTS_BUCKET,
  createJobsRouter,
  createRedisRenderStore,
  createRenderQueue,
  type RenderQueueClient,
  type RenderRedisStore,
  type ResultUrlSigner,
} from './queue/index.js';

export interface ApiDependencies {
  clientOrigin: string;
  checkRedis: () => Promise<boolean>;
  checkDb: () => Promise<boolean>;
  verifyToken: TokenVerifier;
  createProfileClient: (accessToken: string) => ProfileClient;
  createAvatarClient: (accessToken: string) => AvatarClient;
  createProductClient: (accessToken: string) => ProductClient;
  createOutfitClient: (accessToken: string) => OutfitClient;
  usageClient: UsageClient;
  renderStore: RenderRedisStore;
  renderQueue: RenderQueueClient;
  signResultUrl: ResultUrlSigner;
  avatarManifest: AvatarManifest;
  providerName: TryOnProviderName;
  dailyLimit: number;
  maxClothingItems: number;
  isTryonEnabled: () => boolean;
  requiredPolicyVersion: string;
  sseHeartbeatIntervalMs?: number;
  enableRateLimit?: boolean;
}

const acceptConsentBodySchema = z.object({
  accepted: z.literal(true),
  policyVersion: z.string().min(1),
});

export function createApp(deps: ApiDependencies): Express {
  const app = express();

  app.use(
    cors({
      origin: deps.clientOrigin,
      credentials: true,
    }),
  );
  app.use(express.json());

  const requireUser = createRequireUser(deps.verifyToken);
  const requireConsent = createRequireConsent({
    createProfileClient: deps.createProfileClient,
    requiredPolicyVersion: deps.requiredPolicyVersion,
  });
  const authRateLimiter = createAuthRateLimiter();

  app.get('/api/health', async (_req, res) => {
    const [redis, db] = await Promise.all([
      deps.checkRedis().catch(() => false),
      deps.checkDb().catch(() => false),
    ]);
    const ok = redis && db;
    const body: HealthResponse = { ok, redis, db };
    res.status(ok ? 200 : 503).json(body);
  });

  if (deps.enableRateLimit !== false) {
    app.use('/api/me', authRateLimiter);
  }

  // Exempt from requireConsent so users can inspect consent status and accept consent.
  app.get('/api/me', requireUser, async (req, res) => {
    if (!req.user || !req.accessToken) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      const profileClient = deps.createProfileClient(req.accessToken);
      const profile = await ensureProfile(profileClient, req.user.id);
      const consentRequired = !hasValidConsent(profile, deps.requiredPolicyVersion);

      const body: MeResponse = {
        user: req.user,
        profile,
        consentRequired,
        requiredPolicyVersion: deps.requiredPolicyVersion,
      };
      res.status(200).json(body);
    } catch (err) {
      logger.error(
        { userId: req.user.id, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to fetch /api/me',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/me/consent', requireUser, async (req, res) => {
    if (!req.user || !req.accessToken) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const parsed = acceptConsentBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid consent payload' });
      return;
    }

    if (parsed.data.policyVersion !== deps.requiredPolicyVersion) {
      res.status(400).json({
        error: 'Consent policy version mismatch',
        requiredPolicyVersion: deps.requiredPolicyVersion,
      });
      return;
    }

    try {
      const profileClient = deps.createProfileClient(req.accessToken);
      const profile = await acceptConsent(profileClient, req.user.id, deps.requiredPolicyVersion);

      const body: MeResponse = {
        user: req.user,
        profile,
        consentRequired: false,
        requiredPolicyVersion: deps.requiredPolicyVersion,
      };
      res.status(200).json(body);
    } catch (err) {
      logger.error(
        { userId: req.user.id, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to save consent',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.use(
    '/api/avatars',
    requireUser,
    requireConsent,
    createAvatarRouter({
      manifest: deps.avatarManifest,
      createAvatarClient: deps.createAvatarClient,
      enableRateLimit: deps.enableRateLimit,
    }),
  );

  app.use(
    '/api/products',
    requireUser,
    requireConsent,
    createProductsRouter({
      createProductClient: deps.createProductClient,
      enableRateLimit: deps.enableRateLimit,
    }),
  );

  app.use(
    '/api/outfits',
    requireUser,
    requireConsent,
    createOutfitRouter({
      createOutfitClient: deps.createOutfitClient,
      createAvatarClient: deps.createAvatarClient,
      createProductClient: deps.createProductClient,
      usageClient: deps.usageClient,
      avatarManifest: deps.avatarManifest,
      providerName: deps.providerName,
      dailyLimit: deps.dailyLimit,
      maxClothingItems: deps.maxClothingItems,
      isTryonEnabled: deps.isTryonEnabled,
      renderStore: deps.renderStore,
      renderQueue: deps.renderQueue,
      enableRateLimit: deps.enableRateLimit,
    }),
  );

  app.use(
    '/api/jobs',
    requireUser,
    requireConsent,
    createJobsRouter({
      renderStore: deps.renderStore,
      signResultUrl: deps.signResultUrl,
      heartbeatIntervalMs: deps.sseHeartbeatIntervalMs,
      enableRateLimit: deps.enableRateLimit,
    }),
  );

  return app;
}

async function main(): Promise<void> {
  const config = getConfig();
  const avatarManifest = loadAvatarManifest();
  const healthRedisClient = createHealthRedisClient(config.REDIS_URL);
  const bullmqRedis = createBullMQConnection(config.REDIS_URL);
  const stateRedis = createBullMQConnection(config.REDIS_URL);
  const supabaseAdmin = createSupabaseAdmin(config.SUPABASE_URL, config.SUPABASE_SECRET_KEY);
  const supabaseAuthClient = createSupabaseAuthClient(
    config.SUPABASE_URL,
    config.SUPABASE_PUBLISHABLE_KEY,
  );

  const renderStore = createRedisRenderStore(stateRedis);
  const renderQueue = createRenderQueue(bullmqRedis);
  const usageClient = createSupabaseUsageClient(supabaseAdmin);

  const app = createApp({
    clientOrigin: config.CLIENT_ORIGIN,
    checkRedis: () => checkRedisHealth(healthRedisClient),
    checkDb: () => checkDbHealth(supabaseAdmin),
    verifyToken: createSupabaseTokenVerifier(supabaseAuthClient.auth),
    createProfileClient: (accessToken) =>
      createSupabaseProfileClient(
        createSupabaseUserClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, accessToken),
      ),
    createAvatarClient: (accessToken) =>
      createSupabaseAvatarClient(
        createSupabaseUserClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, accessToken),
      ),
    createProductClient: (accessToken) =>
      createSupabaseProductClient(
        createSupabaseUserClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, accessToken),
      ),
    createOutfitClient: (accessToken) =>
      createSupabaseOutfitClient(
        createSupabaseUserClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, accessToken),
      ),
    usageClient,
    renderStore,
    renderQueue,
    signResultUrl: (userId, imagePath) =>
      createUserScopedSignedUrl(supabaseAdmin, RESULTS_BUCKET, userId, imagePath, 3600),
    avatarManifest,
    providerName: config.TRYON_PROVIDER,
    dailyLimit: config.DAILY_TRYON_LIMIT,
    maxClothingItems: config.MAX_CLOTHING_ITEMS_PER_OUTFIT,
    isTryonEnabled: () => config.TRYON_ENABLED,
    requiredPolicyVersion: config.CONSENT_POLICY_VERSION,
  });

  const server = app.listen(config.PORT, () => {
    logger.info(
      { port: config.PORT, avatarAssets: avatarManifest.assets.length },
      'API server started',
    );
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down API server');
    server.close();
    await renderQueue.close().catch(() => undefined);
    await healthRedisClient.quit().catch(() => undefined);
    await bullmqRedis.quit().catch(() => undefined);
    await stateRedis.quit().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((err) => {
    logger.error({ err: err instanceof Error ? err.message : 'unknown' }, 'API failed to start');
    process.exit(1);
  });
}
