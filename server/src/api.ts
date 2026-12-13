import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import { z } from 'zod';
import type { HealthResponse, MeResponse } from '@tryon/shared';
import { getConfig } from './config.js';
import { logger } from './lib/logger.js';
import { checkRedisHealth, createHealthRedisClient } from './lib/redis.js';
import {
  checkDbHealth,
  createSupabaseAdmin,
  createSupabaseAuthClient,
  createSupabaseUserClient,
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
  acceptConsent,
  createRequireConsent,
  createSupabaseProfileClient,
  ensureProfile,
  hasValidConsent,
  type ProfileClient,
} from './modules/users/index.js';

export interface ApiDependencies {
  clientOrigin: string;
  checkRedis: () => Promise<boolean>;
  checkDb: () => Promise<boolean>;
  verifyToken: TokenVerifier;
  createProfileClient: (accessToken: string) => ProfileClient;
  createAvatarClient: (accessToken: string) => AvatarClient;
  avatarManifest: AvatarManifest;
  requiredPolicyVersion: string;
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

  return app;
}

async function main(): Promise<void> {
  const config = getConfig();
  const avatarManifest = loadAvatarManifest();
  const redisClient = createHealthRedisClient(config.REDIS_URL);
  const supabaseAdmin = createSupabaseAdmin(config.SUPABASE_URL, config.SUPABASE_SECRET_KEY);
  const supabaseAuthClient = createSupabaseAuthClient(
    config.SUPABASE_URL,
    config.SUPABASE_PUBLISHABLE_KEY,
  );

  const app = createApp({
    clientOrigin: config.CLIENT_ORIGIN,
    checkRedis: () => checkRedisHealth(redisClient),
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
    avatarManifest,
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
    await redisClient.quit().catch(() => undefined);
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
