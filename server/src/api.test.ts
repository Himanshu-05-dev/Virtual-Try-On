import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser, Profile } from '@tryon/shared';
import { createApp } from './api.js';
import { createRequireUser } from './middleware/auth.js';
import {
  createRequireConsent,
  type ProfileClient,
  type ProfileUpsertPayload,
} from './modules/users/index.js';

function createTestHarness(options?: {
  checkRedis?: () => Promise<boolean>;
  checkDb?: () => Promise<boolean>;
  requiredPolicyVersion?: string;
}) {
  // App-level simulation of Postgres RLS for offline API tests.
  // Real PostgreSQL RLS policies are verified manually against Supabase.
  const rows = new Map<string, Profile>();
  const tokenMap = new Map<string, AuthUser>([
    ['token-user-a', { id: 'user-a', email: 'a@example.com' }],
    ['token-user-b', { id: 'user-b', email: 'b@example.com' }],
  ]);

  const verifyToken = async (token: string): Promise<AuthUser | null> => {
    // Rejects anon/publishable tokens or unknown tokens just like createSupabaseTokenVerifier
    return tokenMap.get(token) ?? null;
  };

  const createProfileClient = (accessToken: string): ProfileClient => {
    const caller = tokenMap.get(accessToken);
    if (!caller) {
      throw new Error('Unexpected unauthenticated profile client call');
    }
    return {
      getByUserId: async (userId: string) => {
        if (userId !== caller.id) {
          return { data: null, error: null };
        }
        const found = rows.get(userId);
        return { data: found ? { ...found } : null, error: null };
      },
      upsertByUserId: async (payload: ProfileUpsertPayload) => {
        if (payload.user_id !== caller.id) {
          return {
            data: null,
            error: { message: 'new row violates row-level security policy (simulated)' },
          };
        }
        const existing = rows.get(payload.user_id);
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
          created_at: existing?.created_at ?? new Date().toISOString(),
        };
        rows.set(payload.user_id, nextRow);
        return { data: { ...nextRow }, error: null };
      },
    };
  };

  const requiredPolicyVersion = options?.requiredPolicyVersion ?? '2026-01';

  const app = createApp({
    clientOrigin: 'http://localhost:5173',
    checkRedis: options?.checkRedis ?? vi.fn().mockResolvedValue(true),
    checkDb: options?.checkDb ?? vi.fn().mockResolvedValue(true),
    verifyToken,
    createProfileClient,
    requiredPolicyVersion,
    enableRateLimit: false,
  });

  // Simulated future data route protected by both requireUser and requireConsent
  const requireUser = createRequireUser(verifyToken);
  const requireConsent = createRequireConsent({
    createProfileClient,
    requiredPolicyVersion,
  });
  app.get('/api/test-protected-data', requireUser, requireConsent, (req, res) => {
    res.status(200).json({ ok: true, userId: req.user?.id });
  });

  return { app, rows };
}

describe('GET /api/health', () => {
  it('returns 200 and only boolean fields when redis and db are healthy', async () => {
    const { app } = createTestHarness();
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, redis: true, db: true });
    expect(Object.keys(res.body).sort()).toEqual(['db', 'ok', 'redis']);
  });

  it('returns 503 with ok: false when redis is down', async () => {
    const { app } = createTestHarness({
      checkRedis: vi.fn().mockResolvedValue(false),
    });
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, redis: false, db: true });
    expect(Object.keys(res.body).sort()).toEqual(['db', 'ok', 'redis']);
  });

  it('handles rejected checks without leaking error details', async () => {
    const { app } = createTestHarness({
      checkRedis: vi.fn().mockRejectedValue(new Error('secret-host:6379 refused')),
      checkDb: vi.fn().mockRejectedValue(new Error('secret-token invalid')),
    });
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, redis: false, db: false });
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });
});

describe('CORS configuration', () => {
  it('allows CLIENT_ORIGIN and rejects untrusted origins', async () => {
    const { app } = createTestHarness();

    const allowed = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const blocked = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(blocked.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(blocked.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    expect(blocked.headers['access-control-allow-origin']).not.toBe('*');
  });
});

describe('/api/me, /api/me/consent, and app-level RLS simulation', () => {
  it('returns 401 on /api/me when missing or non-user token is supplied', async () => {
    const { app } = createTestHarness();

    const noAuth = await request(app).get('/api/me');
    expect(noAuth.status).toBe(401);

    const anonKey = await request(app)
      .get('/api/me')
      .set('Authorization', 'Bearer sb_publishable_fake');
    expect(anonKey.status).toBe(401);
  });

  it('allows /api/me and /api/me/consent before consent, while gating protected data routes with 403', async () => {
    const { app } = createTestHarness();

    // Before consent: /api/me works and flags consentRequired: true
    const meBefore = await request(app).get('/api/me').set('Authorization', 'Bearer token-user-a');
    expect(meBefore.status).toBe(200);
    expect(meBefore.body.user).toEqual({ id: 'user-a', email: 'a@example.com' });
    expect(meBefore.body.consentRequired).toBe(true);
    expect(meBefore.body.profile.consent_accepted_at).toBeNull();

    // Protected data route returns 403 before consent
    const protectedBefore = await request(app)
      .get('/api/test-protected-data')
      .set('Authorization', 'Bearer token-user-a');
    expect(protectedBefore.status).toBe(403);
    expect(protectedBefore.body.code).toBe('CONSENT_REQUIRED');

    // Accepting consent via /api/me/consent succeeds
    const consentRes = await request(app)
      .post('/api/me/consent')
      .set('Authorization', 'Bearer token-user-a')
      .send({ accepted: true, policyVersion: '2026-01' });
    expect(consentRes.status).toBe(200);
    expect(consentRes.body.consentRequired).toBe(false);
    expect(consentRes.body.profile.consent_policy_version).toBe('2026-01');
    expect(consentRes.body.profile.consent_accepted_at).toBeTruthy();

    // Protected data route succeeds after consent
    const protectedAfter = await request(app)
      .get('/api/test-protected-data')
      .set('Authorization', 'Bearer token-user-a');
    expect(protectedAfter.status).toBe(200);
    expect(protectedAfter.body).toEqual({ ok: true, userId: 'user-a' });
  });

  it('ignores spoofed user_id in request body and prevents cross-user access (app-level RLS simulation)', async () => {
    const { app, rows } = createTestHarness();
    rows.set('user-b', {
      user_id: 'user-b',
      consent_accepted_at: '2026-01-05T10:00:00.000Z',
      consent_policy_version: '2026-01',
      created_at: '2026-01-01T00:00:00.000Z',
    });

    // User A sends spoofed user_id: 'user-b' in query/body
    const meRes = await request(app)
      .get('/api/me?user_id=user-b')
      .set('Authorization', 'Bearer token-user-a');
    expect(meRes.status).toBe(200);
    expect(meRes.body.profile.user_id).toBe('user-a');
    expect(meRes.body.profile.consent_accepted_at).toBeNull();

    const consentRes = await request(app)
      .post('/api/me/consent')
      .set('Authorization', 'Bearer token-user-a')
      .send({ user_id: 'user-b', accepted: true, policyVersion: '2026-01' });
    expect(consentRes.status).toBe(200);
    expect(consentRes.body.profile.user_id).toBe('user-a');

    // User B's profile remains completely untouched
    expect(rows.get('user-b')?.consent_accepted_at).toBe('2026-01-05T10:00:00.000Z');
  });

  it('rejects invalid consent payloads and outdated policy versions', async () => {
    const { app } = createTestHarness();

    const notAccepted = await request(app)
      .post('/api/me/consent')
      .set('Authorization', 'Bearer token-user-a')
      .send({ accepted: false, policyVersion: '2026-01' });
    expect(notAccepted.status).toBe(400);

    const wrongVersion = await request(app)
      .post('/api/me/consent')
      .set('Authorization', 'Bearer token-user-a')
      .send({ accepted: true, policyVersion: '2025-01' });
    expect(wrongVersion.status).toBe(400);
  });
});
