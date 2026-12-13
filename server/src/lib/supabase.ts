import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { logger } from './logger.js';

const HEALTH_TIMEOUT_MS = 3000;

export function createSupabaseAdmin(url: string, secretKey: string): SupabaseClient {
  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function createSupabaseAuthClient(url: string, publishableKey: string): SupabaseClient {
  return createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function createSupabaseUserClient(
  url: string,
  publishableKey: string,
  accessToken: string,
): SupabaseClient {
  return createClient(url, publishableKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export async function checkDbHealth(client: SupabaseClient): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const queryPromise = client.auth.admin.listUsers({ page: 1, perPage: 1 });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Supabase health check timeout')),
        HEALTH_TIMEOUT_MS,
      );
    });
    const { error } = await Promise.race([queryPromise, timeoutPromise]);
    if (error) {
      logger.warn({ err: error.message }, 'Supabase health check returned error');
      return false;
    }
    return true;
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : 'unknown' },
      'Supabase health check failed',
    );
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
