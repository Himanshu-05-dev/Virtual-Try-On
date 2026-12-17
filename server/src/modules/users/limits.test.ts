import { describe, expect, it, vi } from 'vitest';
import {
  DailyLimitReachedError,
  TRYON_STEP_ACTION,
  assertDailyTryOnLimit,
  getNextUtcMidnightIso,
  getStartOfUtcDayIso,
  getUsageSummary,
  recordTryOnCall,
  type UsageClient,
} from './index.js';

function createMemoryUsageClient() {
  const logs: Array<{ userId: string; action: string; createdAt: string }> = [];

  const client: UsageClient = {
    countActionsSince: vi.fn(async (userId, action, sinceIso) => ({
      data: logs.filter(
        (l) => l.userId === userId && l.action === action && l.createdAt >= sinceIso,
      ).length,
      error: null,
    })),
    insertAction: vi.fn(async (userId, action) => {
      logs.push({ userId, action, createdAt: new Date().toISOString() });
      return { error: null };
    }),
  };

  return { client, logs };
}

describe('usage limits service', () => {
  it('computes UTC day start and next midnight reset boundaries', () => {
    const now = new Date('2026-12-17T18:45:00.000Z');
    expect(getStartOfUtcDayIso(now)).toBe('2026-12-17T00:00:00.000Z');
    expect(getNextUtcMidnightIso(now)).toBe('2026-12-18T00:00:00.000Z');
  });

  it('tracks remaining quota and throws DailyLimitReachedError with resetsAt when exceeded', async () => {
    const { client, logs } = createMemoryUsageClient();
    const now = new Date();

    // Seed 2 calls for user-a today and 5 for user-b (should not affect user-a)
    logs.push(
      { userId: 'user-a', action: TRYON_STEP_ACTION, createdAt: now.toISOString() },
      { userId: 'user-a', action: TRYON_STEP_ACTION, createdAt: now.toISOString() },
      { userId: 'user-b', action: TRYON_STEP_ACTION, createdAt: now.toISOString() },
    );

    const summary = await getUsageSummary(client, 'user-a', 3, now);
    expect(summary.usedToday).toBe(2);
    expect(summary.remaining).toBe(1);

    await expect(assertDailyTryOnLimit(client, 'user-a', 3, now)).resolves.toMatchObject({
      usedToday: 2,
      remaining: 1,
    });

    await recordTryOnCall(client, 'user-a');
    await expect(assertDailyTryOnLimit(client, 'user-a', 3, now)).rejects.toBeInstanceOf(
      DailyLimitReachedError,
    );

    try {
      await assertDailyTryOnLimit(client, 'user-a', 3, now);
    } catch (err) {
      expect(err).toBeInstanceOf(DailyLimitReachedError);
      const limitErr = err as DailyLimitReachedError;
      expect(limitErr.code).toBe('DAILY_LIMIT_REACHED');
      expect(limitErr.resetsAt).toBe(getNextUtcMidnightIso(now));
    }
  });
});
