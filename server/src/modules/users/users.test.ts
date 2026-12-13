import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { Profile } from '@tryon/shared';
import {
  acceptConsent,
  createRequireConsent,
  ensureProfile,
  getProfile,
  hasValidConsent,
  type ProfileClient,
  type ProfileQueryResult,
  type ProfileUpsertPayload,
} from './index.js';

/**
 * App-level simulation of Postgres RLS for offline unit tests.
 * Real PostgreSQL RLS policies in supabase/migrations/0001_create_profiles.sql
 * must be verified manually against Supabase.
 */
class InMemoryRlsSimulatedProfileStore {
  private readonly rows = new Map<string, Profile>();

  seed(profile: Profile): void {
    this.rows.set(profile.user_id, { ...profile });
  }

  snapshot(userId: string): Profile | undefined {
    const row = this.rows.get(userId);
    return row ? { ...row } : undefined;
  }

  forAuthenticatedUser(authUid: string): ProfileClient {
    return {
      getByUserId: async (userId: string): Promise<ProfileQueryResult<Profile>> => {
        // App-level RLS simulation: mirrors `using (user_id = (select auth.uid()))`
        if (userId !== authUid) {
          return { data: null, error: null };
        }
        const found = this.rows.get(userId);
        return { data: found ? { ...found } : null, error: null };
      },

      upsertByUserId: async (
        payload: ProfileUpsertPayload,
      ): Promise<ProfileQueryResult<Profile>> => {
        // App-level RLS simulation: mirrors `with check (user_id = (select auth.uid()))`
        if (payload.user_id !== authUid) {
          return {
            data: null,
            error: { message: 'new row violates row-level security policy (simulated)' },
          };
        }

        const existing = this.rows.get(payload.user_id);
        const now = new Date().toISOString();
        const nextRow: Profile = {
          user_id: payload.user_id,
          consent_accepted_at:
            payload.consent_accepted_at !== undefined
              ? payload.consent_accepted_at
              : (existing?.consent_accepted_at ?? null),
          consent_policy_version:
            payload.consent_policy_version !== undefined
              ? payload.consent_policy_version
              : (existing?.consent_policy_version ?? null),
          created_at: existing?.created_at ?? now,
        };
        this.rows.set(payload.user_id, nextRow);
        return { data: { ...nextRow }, error: null };
      },
    };
  }
}

function createMockResponse() {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  return { status, json } as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
}

describe('users service (app-level RLS simulation)', () => {
  it('prevents User A from reading or mutating User B profile in app-level RLS simulation', async () => {
    const store = new InMemoryRlsSimulatedProfileStore();
    store.seed({
      user_id: 'user-a',
      consent_accepted_at: null,
      consent_policy_version: null,
      created_at: '2026-01-01T00:00:00.000Z',
    });
    store.seed({
      user_id: 'user-b',
      consent_accepted_at: '2026-01-02T00:00:00.000Z',
      consent_policy_version: '2026-01',
      created_at: '2026-01-01T00:00:00.000Z',
    });

    const userAClient = store.forAuthenticatedUser('user-a');

    // User A cannot read User B's profile
    await expect(getProfile(userAClient, 'user-b')).resolves.toBeNull();
    // User A cannot overwrite User B's consent
    await expect(acceptConsent(userAClient, 'user-b', '2026-01')).rejects.toThrow(/row-level/);

    // User A can read and update their own profile without touching User B
    const ownProfile = await ensureProfile(userAClient, 'user-a');
    expect(ownProfile.user_id).toBe('user-a');

    const accepted = await acceptConsent(userAClient, 'user-a', '2026-01');
    expect(accepted.consent_policy_version).toBe('2026-01');
    expect(store.snapshot('user-b')?.consent_accepted_at).toBe('2026-01-02T00:00:00.000Z');
  });

  it('validates consent status and policy version mismatch', () => {
    expect(hasValidConsent(null, '2026-01')).toBe(false);
    expect(
      hasValidConsent(
        {
          user_id: 'u1',
          consent_accepted_at: null,
          consent_policy_version: '2026-01',
          created_at: '2026-01-01T00:00:00.000Z',
        },
        '2026-01',
      ),
    ).toBe(false);
    expect(
      hasValidConsent(
        {
          user_id: 'u1',
          consent_accepted_at: '2026-01-02T00:00:00.000Z',
          consent_policy_version: '2025-12',
          created_at: '2026-01-01T00:00:00.000Z',
        },
        '2026-01',
      ),
    ).toBe(false);
    expect(
      hasValidConsent(
        {
          user_id: 'u1',
          consent_accepted_at: '2026-01-02T00:00:00.000Z',
          consent_policy_version: '2026-01',
          created_at: '2026-01-01T00:00:00.000Z',
        },
        '2026-01',
      ),
    ).toBe(true);
  });
});

describe('createRequireConsent middleware', () => {
  it('returns 401 when req.user is missing', async () => {
    const store = new InMemoryRlsSimulatedProfileStore();
    const requireConsent = createRequireConsent({
      createProfileClient: (token) => store.forAuthenticatedUser(token),
      requiredPolicyVersion: '2026-01',
    });

    const req = { headers: {} } as Request;
    const res = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;

    await requireConsent(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 403 when profile does not exist', async () => {
    const store = new InMemoryRlsSimulatedProfileStore();
    const requireConsent = createRequireConsent({
      createProfileClient: (token) => store.forAuthenticatedUser(token),
      requiredPolicyVersion: '2026-01',
    });

    const req = {
      user: { id: 'user-a', email: 'a@example.com' },
      accessToken: 'user-a',
    } as Request;
    const res = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;

    await requireConsent(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      error: 'Consent required',
      code: 'CONSENT_REQUIRED',
      requiredPolicyVersion: '2026-01',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 403 when consent is missing or policy version is outdated', async () => {
    const store = new InMemoryRlsSimulatedProfileStore();
    store.seed({
      user_id: 'user-a',
      consent_accepted_at: '2026-01-01T00:00:00.000Z',
      consent_policy_version: '2025-12',
      created_at: '2026-01-01T00:00:00.000Z',
    });

    const requireConsent = createRequireConsent({
      createProfileClient: (token) => store.forAuthenticatedUser(token),
      requiredPolicyVersion: '2026-01',
    });

    const req = {
      user: { id: 'user-a', email: 'a@example.com' },
      accessToken: 'user-a',
    } as Request;
    const res = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;

    await requireConsent(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next when consent timestamp and policy version match', async () => {
    const store = new InMemoryRlsSimulatedProfileStore();
    store.seed({
      user_id: 'user-a',
      consent_accepted_at: '2026-01-02T00:00:00.000Z',
      consent_policy_version: '2026-01',
      created_at: '2026-01-01T00:00:00.000Z',
    });

    const requireConsent = createRequireConsent({
      createProfileClient: (token) => store.forAuthenticatedUser(token),
      requiredPolicyVersion: '2026-01',
    });

    const req = {
      user: { id: 'user-a', email: 'a@example.com' },
      accessToken: 'user-a',
    } as Request;
    const res = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;

    await requireConsent(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('returns 500 without leaking database errors when profile lookup fails', async () => {
    const failingClient: ProfileClient = {
      getByUserId: vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'secret connection string failure' },
      }),
      upsertByUserId: vi.fn(),
    };
    const requireConsent = createRequireConsent({
      createProfileClient: () => failingClient,
      requiredPolicyVersion: '2026-01',
    });

    const req = {
      user: { id: 'user-a', email: 'a@example.com' },
      accessToken: 'user-a',
    } as Request;
    const res = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;

    await requireConsent(req, res, next);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error' });
    expect(next).not.toHaveBeenCalled();
  });
});
