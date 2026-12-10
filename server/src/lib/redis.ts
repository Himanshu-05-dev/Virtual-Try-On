import { Redis } from 'ioredis';
import { logger } from './logger.js';

const HEALTH_TIMEOUT_MS = 2000;

export function createBullMQConnection(redisUrl: string): Redis {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
  });

  client.on('error', (err) => {
    logger.error({ err: err.message }, 'Redis BullMQ connection error');
  });

  return client;
}

export function createHealthRedisClient(redisUrl: string): Redis {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableOfflineQueue: false,
  });

  client.on('error', (err) => {
    logger.warn({ err: err.message }, 'Redis health client error');
  });

  return client;
}

export async function checkRedisHealth(client: Redis): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const pingPromise = client.ping();
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Redis ping timeout')), HEALTH_TIMEOUT_MS);
    });
    const result = await Promise.race([pingPromise, timeoutPromise]);
    return result === 'PONG';
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : 'unknown' },
      'Redis health check failed',
    );
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
