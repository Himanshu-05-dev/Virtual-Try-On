import type { SupabaseClient } from '@supabase/supabase-js';
import type { UsageSummary } from '@tryon/shared';

export const TRYON_STEP_ACTION = 'tryon_step';

export interface UsageQueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}

export interface UsageClient {
  countActionsSince(
    userId: string,
    action: string,
    sinceIso: string,
  ): Promise<UsageQueryResult<number>>;
  insertAction(userId: string, action: string): Promise<{ error: { message: string } | null }>;
}

export class DailyLimitReachedError extends Error {
  readonly code = 'DAILY_LIMIT_REACHED';
  readonly limit: number;
  readonly used: number;
  readonly resetsAt: string;

  constructor(limit: number, used: number, resetsAt: string) {
    super(`Daily try-on limit of ${limit} reached. Resets at ${resetsAt}.`);
    this.name = 'DailyLimitReachedError';
    this.limit = limit;
    this.used = used;
    this.resetsAt = resetsAt;
  }
}

export function getStartOfUtcDayIso(now = new Date()): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

export function getNextUtcMidnightIso(now = new Date()): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  ).toISOString();
}

export function createSupabaseUsageClient(supabaseAdmin: SupabaseClient): UsageClient {
  return {
    async countActionsSince(
      userId: string,
      action: string,
      sinceIso: string,
    ): Promise<UsageQueryResult<number>> {
      const { count, error } = await supabaseAdmin
        .from('usage_logs')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('action', action)
        .gte('created_at', sinceIso);

      return {
        data: count ?? 0,
        error: error ? { message: error.message } : null,
      };
    },

    async insertAction(
      userId: string,
      action: string,
    ): Promise<{ error: { message: string } | null }> {
      const { error } = await supabaseAdmin.from('usage_logs').insert({
        user_id: userId,
        action,
      });
      return { error: error ? { message: error.message } : null };
    },
  };
}

export async function getUsageSummary(
  client: UsageClient,
  userId: string,
  dailyLimit: number,
  now = new Date(),
): Promise<UsageSummary> {
  const sinceIso = getStartOfUtcDayIso(now);
  const { data: usedToday, error } = await client.countActionsSince(
    userId,
    TRYON_STEP_ACTION,
    sinceIso,
  );
  if (error || usedToday === null) {
    throw new Error(`Failed to check daily usage: ${error?.message ?? 'unknown'}`);
  }

  return {
    usedToday,
    dailyLimit,
    remaining: Math.max(0, dailyLimit - usedToday),
    resetsAt: getNextUtcMidnightIso(now),
  };
}

export async function assertDailyTryOnLimit(
  client: UsageClient,
  userId: string,
  dailyLimit: number,
  now = new Date(),
): Promise<UsageSummary> {
  const summary = await getUsageSummary(client, userId, dailyLimit, now);
  if (summary.usedToday >= dailyLimit) {
    throw new DailyLimitReachedError(dailyLimit, summary.usedToday, summary.resetsAt);
  }
  return summary;
}

export async function recordTryOnCall(client: UsageClient, userId: string): Promise<void> {
  const { error } = await client.insertAction(userId, TRYON_STEP_ACTION);
  if (error) {
    throw new Error(`Failed to record try-on usage: ${error.message}`);
  }
}
