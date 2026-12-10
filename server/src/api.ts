import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import type { HealthResponse } from '@tryon/shared';
import { getConfig } from './config.js';
import { logger } from './lib/logger.js';
import { checkRedisHealth, createHealthRedisClient } from './lib/redis.js';
import { checkDbHealth, createSupabaseAdmin } from './lib/supabase.js';

export interface ApiDependencies {
  clientOrigin: string;
  checkRedis: () => Promise<boolean>;
  checkDb: () => Promise<boolean>;
}

export function createApp(deps: ApiDependencies): Express {
  const app = express();

  app.use(
    cors({
      origin: deps.clientOrigin,
      credentials: true,
    }),
  );
  app.use(express.json());

  app.get('/api/health', async (_req, res) => {
    const [redis, db] = await Promise.all([
      deps.checkRedis().catch(() => false),
      deps.checkDb().catch(() => false),
    ]);
    const ok = redis && db;
    const body: HealthResponse = { ok, redis, db };
    res.status(ok ? 200 : 503).json(body);
  });

  return app;
}

async function main(): Promise<void> {
  const config = getConfig();
  const redisClient = createHealthRedisClient(config.REDIS_URL);
  const supabaseAdmin = createSupabaseAdmin(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY);

  const app = createApp({
    clientOrigin: config.CLIENT_ORIGIN,
    checkRedis: () => checkRedisHealth(redisClient),
    checkDb: () => checkDbHealth(supabaseAdmin),
  });

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT }, 'API server started');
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
