import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'bullmq';
import { getConfig } from './config.js';
import { logger } from './lib/logger.js';
import { createBullMQConnection } from './lib/redis.js';
import { createSupabaseAdmin } from './lib/supabase.js';
import { getProvider } from './modules/tryon/index.js';
import { createSupabaseUsageClient } from './modules/users/index.js';
import {
  OUTFIT_RENDER_QUEUE_NAME,
  createRedisRenderStore,
  createSupabaseRenderAdapters,
  processRenderJob,
  type RenderJobData,
} from './queue/index.js';

async function main(): Promise<void> {
  const config = getConfig();
  const workerConnection = createBullMQConnection(config.REDIS_URL);
  const stateConnection = createBullMQConnection(config.REDIS_URL);
  const supabaseAdmin = createSupabaseAdmin(config.SUPABASE_URL, config.SUPABASE_SECRET_KEY);

  const renderStore = createRedisRenderStore(stateConnection);
  const { storage, db } = createSupabaseRenderAdapters(supabaseAdmin);
  const usageClient = createSupabaseUsageClient(supabaseAdmin);

  const worker = new Worker<RenderJobData>(
    OUTFIT_RENDER_QUEUE_NAME,
    async (job) => {
      await processRenderJob(job.data, {
        store: renderStore,
        storage,
        db,
        usageClient,
        getProvider: () =>
          getProvider({
            providerName: job.data.providerName,
            mockFailRate: config.MOCK_FAIL_RATE,
            mockDelayMs: config.MOCK_DELAY_MS,
          }),
        dailyLimit: config.DAILY_TRYON_LIMIT,
        isTryonEnabled: () => config.TRYON_ENABLED,
      });
    },
    {
      connection: workerConnection,
      concurrency: config.WORKER_CONCURRENCY,
      lockDuration: 60000,
      stalledInterval: 30000,
    },
  );

  worker.on('error', (err) => {
    logger.error({ err: err.message }, 'BullMQ worker error');
  });

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'BullMQ render job failed unexpectedly');
  });

  worker.on('ready', () => {
    logger.info({ concurrency: config.WORKER_CONCURRENCY }, 'worker started');
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down worker');
    await worker.close();
    await workerConnection.quit().catch(() => undefined);
    await stateConnection.quit().catch(() => undefined);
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
    logger.error({ err: err instanceof Error ? err.message : 'unknown' }, 'Worker failed to start');
    process.exit(1);
  });
}
