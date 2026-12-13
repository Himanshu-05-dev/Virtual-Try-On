import type { SupabaseClient } from '@supabase/supabase-js';
import type { Profile } from '@tryon/shared';

export interface ProfileQueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}

export interface ProfileUpsertPayload {
  user_id: string;
  consent_accepted_at?: string | null;
  consent_policy_version?: string | null;
}

export interface ProfileClient {
  getByUserId(userId: string): Promise<ProfileQueryResult<Profile>>;
  upsertByUserId(payload: ProfileUpsertPayload): Promise<ProfileQueryResult<Profile>>;
}

const PROFILE_COLUMNS = 'user_id, consent_accepted_at, consent_policy_version, created_at';

export function createSupabaseProfileClient(supabase: SupabaseClient): ProfileClient {
  return {
    async getByUserId(userId: string): Promise<ProfileQueryResult<Profile>> {
      const { data, error } = await supabase
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .eq('user_id', userId)
        .maybeSingle<Profile>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },

    async upsertByUserId(payload: ProfileUpsertPayload): Promise<ProfileQueryResult<Profile>> {
      const { data, error } = await supabase
        .from('profiles')
        .upsert(payload, { onConflict: 'user_id' })
        .select(PROFILE_COLUMNS)
        .single<Profile>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },
  };
}

export async function getProfile(client: ProfileClient, userId: string): Promise<Profile | null> {
  const { data, error } = await client.getByUserId(userId);
  if (error) {
    throw new Error(`Failed to load profile: ${error.message}`);
  }
  return data;
}

export async function ensureProfile(client: ProfileClient, userId: string): Promise<Profile> {
  const existing = await getProfile(client, userId);
  if (existing) {
    return existing;
  }

  // Fallback for auth users created before the handle_new_user trigger existed.
  const { data, error } = await client.upsertByUserId({ user_id: userId });
  if (error || !data) {
    throw new Error(`Failed to ensure profile: ${error?.message ?? 'no row returned'}`);
  }
  return data;
}

export async function acceptConsent(
  client: ProfileClient,
  userId: string,
  policyVersion: string,
): Promise<Profile> {
  const { data, error } = await client.upsertByUserId({
    user_id: userId,
    consent_accepted_at: new Date().toISOString(),
    consent_policy_version: policyVersion,
  });

  if (error || !data) {
    throw new Error(`Failed to record consent: ${error?.message ?? 'no row returned'}`);
  }
  return data;
}

export function hasValidConsent(profile: Profile | null, requiredPolicyVersion: string): boolean {
  if (!profile) {
    return false;
  }
  return (
    Boolean(profile.consent_accepted_at) && profile.consent_policy_version === requiredPolicyVersion
  );
}
