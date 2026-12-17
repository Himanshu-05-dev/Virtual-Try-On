import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { RenderJobData } from './render.types.js';

export const OUTFIT_RENDER_QUEUE_NAME = 'outfit-render';

export interface RenderQueueClient {
  enqueue(job: RenderJobData): Promise<void>;
  close(): Promise<void>;
}

export function createRenderQueue(connection: Redis): RenderQueueClient {
  const queue = new Queue<RenderJobData>(OUTFIT_RENDER_QUEUE_NAME, {
    connection,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: {
        age: 3600,
        count: 200,
      },
      removeOnFail: {
        age: 86400,
        count: 500,
      },
    },
  });

  return {
    async enqueue(job: RenderJobData): Promise<void> {
      await queue.add('render', job, {
        jobId: job.jobId,
      });
    },

    async close(): Promise<void> {
      await queue.close();
    },
  };
}
