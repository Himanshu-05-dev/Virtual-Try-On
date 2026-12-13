import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser, AvatarRecord, Profile } from '@tryon/shared';
import { createApp } from './api.js';
import { createRequireUser } from './middleware/auth.js';
import {
  loadAvatarManifest,
  type AvatarClient,
  type AvatarInsertPayload,
  type AvatarUpdatePayload,
} from './modules/avatar/index.js';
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
  const profileRows = new Map<string, Profile>();
  const avatarRows = new Map<string, AvatarRecord>();
  let nextAvatarSeq = 1;

  const tokenMap = new Map<string, AuthUser>([
    ['token-user-a', { id: 'user-a', email: 'a@example.com' }],
    ['token-user-b', { id: 'user-b', email: 'b@example.com' }],
  ]);

  const verifyToken = async (token: string): Promise<AuthUser | null> => {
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
        const found = profileRows.get(userId);
        return { data: found ? { ...found } : null, error: null };
      },
      upsertByUserId: async (payload: ProfileUpsertPayload) => {
        if (payload.user_id !== caller.id) {
          return {
            data: null,
            error: { message: 'new row violates row-level security policy (simulated)' },
          };
        }
        const existing = profileRows.get(payload.user_id);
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
        profileRows.set(payload.user_id, nextRow);
        return { data: { ...nextRow }, error: null };
      },
    };
  };

  const createAvatarClient = (accessToken: string): AvatarClient => {
    const caller = tokenMap.get(accessToken);
    if (!caller) {
      throw new Error('Unexpected unauthenticated avatar client call');
    }
    return {
      countByUserId: async (userId: string) => {
        if (userId !== caller.id) return { data: 0, error: null };
        let count = 0;
        for (const row of avatarRows.values()) {
          if (row.user_id === userId) count++;
        }
        return { data: count, error: null };
      },
      listByUserId: async (userId: string) => {
        if (userId !== caller.id) return { data: [], error: null };
        const list = Array.from(avatarRows.values())
          .filter((r) => r.user_id === userId)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((r) => ({ ...r }));
        return { data: list, error: null };
      },
      getById: async (userId: string, id: string) => {
        if (userId !== caller.id) return { data: null, error: null };
        const row = avatarRows.get(id);
        if (!row || row.user_id !== caller.id) return { data: null, error: null };
        return { data: { ...row }, error: null };
      },
      insert: async (payload: AvatarInsertPayload) => {
        if (payload.user_id !== caller.id) {
          return {
            data: null,
            error: { message: 'new row violates row-level security policy (simulated)' },
          };
        }
        const id = `00000000-0000-4000-8000-${String(nextAvatarSeq++).padStart(12, '0')}`;
        const row: AvatarRecord = {
          id,
          ...payload,
          created_at: new Date(Date.now() + nextAvatarSeq).toISOString(),
        };
        avatarRows.set(id, row);
        return { data: { ...row }, error: null };
      },
      updateById: async (userId: string, id: string, patch: AvatarUpdatePayload) => {
        if (userId !== caller.id) return { data: null, error: null };
        const row = avatarRows.get(id);
        if (!row || row.user_id !== caller.id) return { data: null, error: null };
        const updated: AvatarRecord = { ...row, ...patch };
        avatarRows.set(id, updated);
        return { data: { ...updated }, error: null };
      },
      deleteById: async (userId: string, id: string) => {
        if (userId !== caller.id) return { data: false, error: null };
        const row = avatarRows.get(id);
        if (!row || row.user_id !== caller.id) return { data: false, error: null };
        avatarRows.delete(id);
        return { data: true, error: null };
      },
      createPreviewSignedUrl: async (previewPath: string) =>
        `https://signed.example/${previewPath}`,
    };
  };

  const requiredPolicyVersion = options?.requiredPolicyVersion ?? '2026-01';
  const avatarManifest = loadAvatarManifest();

  const app = createApp({
    clientOrigin: 'http://localhost:5173',
    checkRedis: options?.checkRedis ?? vi.fn().mockResolvedValue(true),
    checkDb: options?.checkDb ?? vi.fn().mockResolvedValue(true),
    verifyToken,
    createProfileClient,
    createAvatarClient,
    avatarManifest,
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

  return { app, profileRows, avatarRows };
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

    const meBefore = await request(app).get('/api/me').set('Authorization', 'Bearer token-user-a');
    expect(meBefore.status).toBe(200);
    expect(meBefore.body.user).toEqual({ id: 'user-a', email: 'a@example.com' });
    expect(meBefore.body.consentRequired).toBe(true);
    expect(meBefore.body.profile.consent_accepted_at).toBeNull();

    const protectedBefore = await request(app)
      .get('/api/test-protected-data')
      .set('Authorization', 'Bearer token-user-a');
    expect(protectedBefore.status).toBe(403);
    expect(protectedBefore.body.code).toBe('CONSENT_REQUIRED');

    const consentRes = await request(app)
      .post('/api/me/consent')
      .set('Authorization', 'Bearer token-user-a')
      .send({ accepted: true, policyVersion: '2026-01' });
    expect(consentRes.status).toBe(200);
    expect(consentRes.body.consentRequired).toBe(false);
    expect(consentRes.body.profile.consent_policy_version).toBe('2026-01');
    expect(consentRes.body.profile.consent_accepted_at).toBeTruthy();

    const protectedAfter = await request(app)
      .get('/api/test-protected-data')
      .set('Authorization', 'Bearer token-user-a');
    expect(protectedAfter.status).toBe(200);
    expect(protectedAfter.body).toEqual({ ok: true, userId: 'user-a' });
  });

  it('ignores spoofed user_id in request body and prevents cross-user access (app-level RLS simulation)', async () => {
    const { app, profileRows } = createTestHarness();
    profileRows.set('user-b', {
      user_id: 'user-b',
      consent_accepted_at: '2026-01-05T10:00:00.000Z',
      consent_policy_version: '2026-01',
      created_at: '2026-01-01T00:00:00.000Z',
    });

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

    expect(profileRows.get('user-b')?.consent_accepted_at).toBe('2026-01-05T10:00:00.000Z');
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

describe('/api/avatars endpoints (Phase 1)', () => {
  function seedConsentedUsers(profileRows: Map<string, Profile>) {
    for (const userId of ['user-a', 'user-b']) {
      profileRows.set(userId, {
        user_id: userId,
        consent_accepted_at: '2026-01-05T10:00:00.000Z',
        consent_policy_version: '2026-01',
        created_at: '2026-01-01T00:00:00.000Z',
      });
    }
  }

  it('requires authentication (401) and consent (403) on /api/avatars routes', async () => {
    const { app } = createTestHarness();

    expect((await request(app).get('/api/avatars/catalog')).status).toBe(401);
    expect(
      (await request(app).get('/api/avatars/catalog').set('Authorization', 'Bearer token-user-a'))
        .status,
    ).toBe(403);
    expect(
      (await request(app).get('/api/avatars').set('Authorization', 'Bearer token-user-a')).status,
    ).toBe(403);
  });

  it('serves manifest-derived catalog and WebP preview signed URLs', async () => {
    const { app, profileRows } = createTestHarness();
    seedConsentedUsers(profileRows);

    const catalogRes = await request(app)
      .get('/api/avatars/catalog')
      .set('Authorization', 'Bearer token-user-a');
    expect(catalogRes.status).toBe(200);
    expect(catalogRes.body.bodyTypes.map((b: { value: string }) => b.value)).toEqual([
      'slim',
      'average',
      'heavy',
    ]);
    expect(catalogRes.body.skinTones.map((s: { label: string }) => s.label)).toEqual([
      'Fair',
      'Wheatish',
      'Deep',
    ]);

    const previewRes = await request(app)
      .get(
        '/api/avatars/preview?gender=female&bodyType=slim&skinTone=tone1&heightCm=168&weightKg=52',
      )
      .set('Authorization', 'Bearer token-user-a');
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.assetKey).toBe('f_slim_tone1_hair1');
    expect(previewRes.body.previewImagePath).toBe('previews/f_slim_tone1_hair1.webp');
    expect(previewRes.body.imageUrl).toBe(
      'https://signed.example/previews/f_slim_tone1_hair1.webp',
    );
    expect(previewRes.body.suggestedBodyType).toBe('slim');
  });

  it('handles CRUD, validation, 3-avatar cap, and cross-user isolation (app-level RLS simulation)', async () => {
    const { app, profileRows } = createTestHarness();
    seedConsentedUsers(profileRows);

    const badBodyType = await request(app)
      .post('/api/avatars')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        gender: 'female',
        bodyType: 'athletic',
        skinTone: 'tone1',
        heightCm: 165,
        weightKg: 58,
      });
    expect(badBodyType.status).toBe(400);

    // Create 3 avatars for User A (with spoofed user_id ignored)
    const createdIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const createRes = await request(app)
        .post('/api/avatars')
        .set('Authorization', 'Bearer token-user-a')
        .send({
          user_id: 'user-b',
          gender: 'female',
          bodyType: 'average',
          skinTone: 'tone3',
          heightCm: 165,
          weightKg: 60,
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.avatar.user_id).toBe('user-a');
      expect(createRes.body.avatar.hair_style).toBe('hair1');
      expect(createRes.body.avatar.hair_color).toBe('black');
      expect(createRes.body.avatar.preview_image_path).toBe('previews/f_average_tone3_hair1.webp');
      createdIds.push(createRes.body.avatar.id);
    }

    // 4th avatar hits cap of 3
    const capRes = await request(app)
      .post('/api/avatars')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        gender: 'male',
        bodyType: 'slim',
        skinTone: 'tone5',
        heightCm: 175,
        weightKg: 65,
      });
    expect(capRes.status).toBe(409);
    expect(capRes.body.code).toBe('AVATAR_LIMIT_REACHED');

    // User B cannot read, update, or delete User A's avatar
    const getB = await request(app)
      .get(`/api/avatars/${createdIds[0]}`)
      .set('Authorization', 'Bearer token-user-b');
    expect(getB.status).toBe(404);

    const patchB = await request(app)
      .patch(`/api/avatars/${createdIds[0]}`)
      .set('Authorization', 'Bearer token-user-b')
      .send({ bodyType: 'heavy' });
    expect(patchB.status).toBe(404);

    const deleteB = await request(app)
      .delete(`/api/avatars/${createdIds[0]}`)
      .set('Authorization', 'Bearer token-user-b');
    expect(deleteB.status).toBe(404);

    // User A updates and deletes their own avatar
    const patchA = await request(app)
      .patch(`/api/avatars/${createdIds[0]}`)
      .set('Authorization', 'Bearer token-user-a')
      .send({ bodyType: 'heavy', skinTone: 'tone5' });
    expect(patchA.status).toBe(200);
    expect(patchA.body.avatar.base_asset_key).toBe('f_heavy_tone5_hair1');
    expect(patchA.body.avatar.preview_image_path).toBe('previews/f_heavy_tone5_hair1.webp');

    const deleteA = await request(app)
      .delete(`/api/avatars/${createdIds[0]}`)
      .set('Authorization', 'Bearer token-user-a');
    expect(deleteA.status).toBe(200);

    // Invalid UUID returns 400
    const badId = await request(app)
      .get('/api/avatars/not-a-uuid')
      .set('Authorization', 'Bearer token-user-a');
    expect(badId.status).toBe(400);
  });
});
