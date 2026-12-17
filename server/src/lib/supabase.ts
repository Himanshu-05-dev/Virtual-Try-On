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

export function assertUserStoragePath(userId: string, objectPath: string): string {
  const expectedPrefix = `${userId}/`;
  if (!objectPath.startsWith(expectedPrefix) || objectPath.length <= expectedPrefix.length) {
    throw new Error(`Invalid storage object path: must be scoped under ${expectedPrefix}`);
  }
  const rest = objectPath.slice(expectedPrefix.length);
  if (rest.includes('..')) {
    throw new Error('Invalid storage object path: path traversal is not allowed');
  }
  return objectPath;
}

export async function createUserScopedSignedUrl(
  supabase: SupabaseClient,
  bucket: 'products' | 'results',
  userId: string,
  objectPath: string,
  expiresInSeconds = 3600,
): Promise<string | null> {
  const verifiedPath = assertUserStoragePath(userId, objectPath);
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(verifiedPath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    logger.warn(
      { bucket, userId, err: error?.message ?? 'missing signedUrl' },
      'Failed to create user-scoped signed URL',
    );
    return null;
  }

  return data.signedUrl;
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
