import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'bullmq';
import { getConfig } from './config.js';
import { logger } from './lib/logger.js';
import { createBullMQConnection } from './lib/redis.js';

async function main(): Promise<void> {
  const config = getConfig();
  const connection = createBullMQConnection(config.REDIS_URL);

  const worker = new Worker(
    'outfit-render',
    async () => {
      // Phase 0A placeholder: try-on jobs are implemented in Phase 3.
    },
    { connection },
  );

  worker.on('error', (err) => {
    logger.error({ err: err.message }, 'BullMQ worker error');
  });

  worker.on('ready', () => {
    logger.info('worker started');
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down worker');
    await worker.close();
    await connection.quit().catch(() => undefined);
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
