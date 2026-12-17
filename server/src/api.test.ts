import http from 'node:http';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type {
  AuthUser,
  AvatarRecord,
  OutfitRecord,
  Profile,
  RenderEvent,
  Slots,
} from '@tryon/shared';
import { createApp } from './api.js';
import { createRequireUser } from './middleware/auth.js';
import {
  loadAvatarManifest,
  type AvatarClient,
  type AvatarInsertPayload,
  type AvatarUpdatePayload,
} from './modules/avatar/index.js';
import type { OutfitClient } from './modules/outfit/index.js';
import type { ProductClient, ProductRow } from './modules/products/index.js';
import {
  TRYON_STEP_ACTION,
  createRequireConsent,
  type ProfileClient,
  type ProfileUpsertPayload,
  type UsageClient,
} from './modules/users/index.js';
import {
  createInitialJobState,
  emitJobEvent,
  type ActiveOutfitRender,
  type RenderJobData,
  type RenderQueueClient,
  type RenderRedisStore,
  type StoredRenderEvent,
  type StoredRenderJobState,
} from './queue/index.js';

function createTestHarness(options?: {
  checkRedis?: () => Promise<boolean>;
  checkDb?: () => Promise<boolean>;
  requiredPolicyVersion?: string;
  dailyLimit?: number;
  isTryonEnabled?: () => boolean;
}) {
  // App-level simulation of Postgres RLS & Redis for offline API tests.
  // Real PostgreSQL RLS policies and real Redis are verified manually.
  const profileRows = new Map<string, Profile>();
  const avatarRows = new Map<string, AvatarRecord>();
  const productRows = new Map<string, ProductRow>();
  const outfitRows = new Map<string, OutfitRecord>();
  const usageLogs: Array<{ userId: string; action: string; createdAt: string }> = [];
  const jobStates = new Map<string, StoredRenderJobState>();
  const activeRenders = new Map<string, ActiveOutfitRender>();
  const listeners = new Map<string, Set<(event: StoredRenderEvent) => void>>();
  const enqueuedJobs: RenderJobData[] = [];
  const unsubscribeSpies: Array<ReturnType<typeof vi.fn>> = [];

  let nextSeqId = 1;

  const tokenMap = new Map<string, AuthUser>([
    ['token-user-a', { id: 'user-a', email: 'a@example.com' }],
    ['token-user-b', { id: 'user-b', email: 'b@example.com' }],
  ]);

  const verifyToken = async (token: string): Promise<AuthUser | null> => {
    return tokenMap.get(token) ?? null;
  };

  const getCaller = (accessToken: string): AuthUser => {
    const caller = tokenMap.get(accessToken);
    if (!caller) {
      throw new Error('Unexpected unauthenticated client call');
    }
    return caller;
  };

  const createProfileClient = (accessToken: string): ProfileClient => {
    const caller = getCaller(accessToken);
    return {
      getByUserId: async (userId: string) => {
        if (userId !== caller.id) return { data: null, error: null };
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
    const caller = getCaller(accessToken);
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
        const id = `00000000-0000-4000-8000-${String(nextSeqId++).padStart(12, '0')}`;
        const row: AvatarRecord = {
          id,
          ...payload,
          created_at: new Date(Date.now() + nextSeqId).toISOString(),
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

  const createProductClient = (accessToken: string): ProductClient => {
    const caller = getCaller(accessToken);
    return {
      listByUserId: async (userId: string) => {
        if (userId !== caller.id) return { data: [], error: null };
        return {
          data: Array.from(productRows.values())
            .filter((p) => p.user_id === userId)
            .map((p) => ({ ...p })),
          error: null,
        };
      },
      getById: async (userId: string, id: string) => {
        if (userId !== caller.id) return { data: null, error: null };
        const row = productRows.get(id);
        if (!row || row.user_id !== caller.id) return { data: null, error: null };
        return { data: { ...row }, error: null };
      },
      getByIds: async (userId: string, ids: string[]) => {
        if (userId !== caller.id) return { data: [], error: null };
        return {
          data: ids
            .map((id) => productRows.get(id))
            .filter((row): row is ProductRow => Boolean(row && row.user_id === caller.id))
            .map((r) => ({ ...r })),
          error: null,
        };
      },
      createProductSignedUrl: async (_userId, imagePath) => `https://signed.example/${imagePath}`,
    };
  };

  const createOutfitClient = (accessToken: string): OutfitClient => {
    const caller = getCaller(accessToken);
    return {
      listByUserId: async (userId: string) => {
        if (userId !== caller.id) return { data: [], error: null };
        return {
          data: Array.from(outfitRows.values())
            .filter((o) => o.user_id === userId)
            .map((o) => ({ ...o, slots: { ...o.slots } })),
          error: null,
        };
      },
      getById: async (userId: string, id: string) => {
        if (userId !== caller.id) return { data: null, error: null };
        const row = outfitRows.get(id);
        if (!row || row.user_id !== caller.id) return { data: null, error: null };
        return { data: { ...row, slots: { ...row.slots } }, error: null };
      },
      insert: async (userId: string, avatarId: string) => {
        if (userId !== caller.id) {
          return { data: null, error: { message: 'rls simulated violation' } };
        }
        const id = `10000000-0000-4000-8000-${String(nextSeqId++).padStart(12, '0')}`;
        const now = new Date().toISOString();
        const row: OutfitRecord = {
          id,
          user_id: userId,
          avatar_id: avatarId,
          slots: {},
          created_at: now,
          updated_at: now,
        };
        outfitRows.set(id, row);
        return { data: { ...row, slots: {} }, error: null };
      },
      updateSlots: async (userId: string, id: string, slots: Slots) => {
        if (userId !== caller.id) return { data: null, error: null };
        const existing = outfitRows.get(id);
        if (!existing || existing.user_id !== caller.id) return { data: null, error: null };
        const updated: OutfitRecord = {
          ...existing,
          slots: { ...slots },
          updated_at: new Date().toISOString(),
        };
        outfitRows.set(id, updated);
        return { data: { ...updated, slots: { ...updated.slots } }, error: null };
      },
    };
  };

  const usageClient: UsageClient = {
    countActionsSince: async (userId, action, sinceIso) => ({
      data: usageLogs.filter(
        (l) => l.userId === userId && l.action === action && l.createdAt >= sinceIso,
      ).length,
      error: null,
    }),
    insertAction: async (userId, action) => {
      usageLogs.push({ userId, action, createdAt: new Date().toISOString() });
      return { error: null };
    },
  };

  const renderStore: RenderRedisStore = {
    getJobState: async (jobId) => {
      const s = jobStates.get(jobId);
      return s ? (JSON.parse(JSON.stringify(s)) as StoredRenderJobState) : null;
    },
    setJobState: async (state) => {
      jobStates.set(state.jobId, JSON.parse(JSON.stringify(state)) as StoredRenderJobState);
    },
    getActiveRender: async (outfitId) => {
      const a = activeRenders.get(outfitId);
      return a ? { ...a } : null;
    },
    setActiveRender: async (outfitId, active) => {
      activeRenders.set(outfitId, { ...active });
    },
    clearActiveRenderIfMatch: async (outfitId, jobId) => {
      const a = activeRenders.get(outfitId);
      if (a && a.jobId === jobId) {
        activeRenders.delete(outfitId);
      }
    },
    publishJobEvent: async (jobId, event) => {
      const subs = listeners.get(jobId);
      if (subs) {
        for (const cb of subs) cb(event);
      }
    },
    subscribeJobEvents: async (jobId, onEvent) => {
      let set = listeners.get(jobId);
      if (!set) {
        set = new Set();
        listeners.set(jobId, set);
      }
      set.add(onEvent);
      const unsubSpy = vi.fn(async () => {
        set?.delete(onEvent);
      });
      unsubscribeSpies.push(unsubSpy);
      return unsubSpy;
    },
  };

  const renderQueue: RenderQueueClient = {
    enqueue: async (job) => {
      enqueuedJobs.push(job);
    },
    close: async () => undefined,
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
    createProductClient,
    createOutfitClient,
    usageClient,
    renderStore,
    renderQueue,
    signResultUrl: async (_userId, imagePath) => `https://signed.example/results/${imagePath}`,
    avatarManifest,
    providerName: 'mock',
    dailyLimit: options?.dailyLimit ?? 10,
    maxClothingItems: 3,
    isTryonEnabled: options?.isTryonEnabled ?? (() => true),
    requiredPolicyVersion,
    sseHeartbeatIntervalMs: 60000,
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

  return {
    app,
    profileRows,
    avatarRows,
    productRows,
    outfitRows,
    usageLogs,
    renderStore,
    enqueuedJobs,
    unsubscribeSpies,
  };
}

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
      createdIds.push(createRes.body.avatar.id);
    }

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

    expect(
      (
        await request(app)
          .get(`/api/avatars/${createdIds[0]}`)
          .set('Authorization', 'Bearer token-user-b')
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/avatars/${createdIds[0]}`)
          .set('Authorization', 'Bearer token-user-b')
          .send({ bodyType: 'heavy' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/avatars/${createdIds[0]}`)
          .set('Authorization', 'Bearer token-user-b')
      ).status,
    ).toBe(404);

    const patchA = await request(app)
      .patch(`/api/avatars/${createdIds[0]}`)
      .set('Authorization', 'Bearer token-user-a')
      .send({ bodyType: 'heavy', skinTone: 'tone5' });
    expect(patchA.status).toBe(200);
    expect(patchA.body.avatar.base_asset_key).toBe('f_heavy_tone5_hair1');

    const deleteA = await request(app)
      .delete(`/api/avatars/${createdIds[0]}`)
      .set('Authorization', 'Bearer token-user-a');
    expect(deleteA.status).toBe(200);

    const badId = await request(app)
      .get('/api/avatars/not-a-uuid')
      .set('Authorization', 'Bearer token-user-a');
    expect(badId.status).toBe(400);
  });
});

describe('Phase 3: products, outfits, render, limits, and SSE jobs', () => {
  const TOP_ID = '20000000-0000-4000-8000-000000000001';
  const BOTTOM_ID = '20000000-0000-4000-8000-000000000002';
  const EYES_ID = '20000000-0000-4000-8000-000000000003';
  const USER_B_TOP_ID = '20000000-0000-4000-8000-000000000004';

  function seedProducts(productRows: Map<string, ProductRow>) {
    productRows.set(TOP_ID, {
      id: TOP_ID,
      user_id: 'user-a',
      source_url: 'dev://seed/top',
      title: 'Dev Dummy T-Shirt',
      category: 'top',
      image_path: `user-a/${TOP_ID}.png`,
      image_hash: 'hash-top',
      created_at: '2026-01-01T00:00:00.000Z',
    });
    productRows.set(BOTTOM_ID, {
      id: BOTTOM_ID,
      user_id: 'user-a',
      source_url: 'dev://seed/bottom',
      title: 'Dev Dummy Jeans',
      category: 'bottom',
      image_path: `user-a/${BOTTOM_ID}.png`,
      image_hash: 'hash-bottom',
      created_at: '2026-01-01T00:00:00.000Z',
    });
    productRows.set(EYES_ID, {
      id: EYES_ID,
      user_id: 'user-a',
      source_url: 'dev://seed/eyes',
      title: 'Dev Dummy Sunglasses',
      category: 'eyes',
      image_path: `user-a/${EYES_ID}.png`,
      image_hash: 'hash-eyes',
      created_at: '2026-01-01T00:00:00.000Z',
    });
    productRows.set(USER_B_TOP_ID, {
      id: USER_B_TOP_ID,
      user_id: 'user-b',
      source_url: 'dev://seed/top',
      title: 'User B Top',
      category: 'top',
      image_path: `user-b/${USER_B_TOP_ID}.png`,
      image_hash: 'hash-top-b',
      created_at: '2026-01-01T00:00:00.000Z',
    });
  }

  async function createAvatarForUserA(app: ReturnType<typeof createApp>): Promise<string> {
    const res = await request(app)
      .post('/api/avatars')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        gender: 'female',
        bodyType: 'slim',
        skinTone: 'tone1',
        heightCm: 165,
        weightKg: 55,
      });
    return res.body.avatar.id as string;
  }

  it('requires authentication and consent on /api/products, /api/outfits, and /api/jobs', async () => {
    const { app } = createTestHarness();
    expect((await request(app).get('/api/products')).status).toBe(401);
    expect(
      (await request(app).get('/api/products').set('Authorization', 'Bearer token-user-a')).status,
    ).toBe(403);
    expect(
      (await request(app).get('/api/outfits').set('Authorization', 'Bearer token-user-a')).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/jobs/30000000-0000-4000-8000-000000000001')
          .set('Authorization', 'Bearer token-user-a')
      ).status,
    ).toBe(403);
  });

  it('creates outfit, sets slots, rejects NOTHING_TO_RENDER, dedupes identical renders, and does not cancel active job on slot edit', async () => {
    const { app, profileRows, productRows, renderStore, enqueuedJobs } = createTestHarness();
    seedConsentedUsers(profileRows);
    seedProducts(productRows);
    const avatarId = await createAvatarForUserA(app);

    const productsRes = await request(app)
      .get('/api/products')
      .set('Authorization', 'Bearer token-user-a');
    expect(productsRes.status).toBe(200);
    expect(productsRes.body.products).toHaveLength(3);

    const outfitRes = await request(app)
      .post('/api/outfits')
      .set('Authorization', 'Bearer token-user-a')
      .send({ avatarId });
    expect(outfitRes.status).toBe(201);
    const outfitId = outfitRes.body.outfit.id as string;

    // Accessory only -> 400 NOTHING_TO_RENDER
    await request(app)
      .put(`/api/outfits/${outfitId}/slots/eyes`)
      .set('Authorization', 'Bearer token-user-a')
      .send({ productId: EYES_ID });
    const accessoryOnlyRender = await request(app)
      .post(`/api/outfits/${outfitId}/render`)
      .set('Authorization', 'Bearer token-user-a');
    expect(accessoryOnlyRender.status).toBe(400);
    expect(accessoryOnlyRender.body.code).toBe('NOTHING_TO_RENDER');

    // Add clothing item (bottom)
    await request(app)
      .put(`/api/outfits/${outfitId}/slots/bottom`)
      .set('Authorization', 'Bearer token-user-a')
      .send({ productId: BOTTOM_ID });

    // Enqueue render 1
    const render1 = await request(app)
      .post(`/api/outfits/${outfitId}/render`)
      .set('Authorization', 'Bearer token-user-a');
    expect(render1.status).toBe(202);
    expect(render1.body.deduped).toBe(false);
    expect(enqueuedJobs).toHaveLength(1);
    // Worker reads product image_path from DB row via jobData
    expect(enqueuedJobs[0].steps[0].productImagePath).toBe(`user-a/${BOTTOM_ID}.png`);

    // Identical active render dedupes
    const render2 = await request(app)
      .post(`/api/outfits/${outfitId}/render`)
      .set('Authorization', 'Bearer token-user-a');
    expect(render2.status).toBe(202);
    expect(render2.body).toEqual({ jobId: render1.body.jobId, deduped: true });
    expect(enqueuedJobs).toHaveLength(1);

    // Editing slots (PUT / DELETE) does NOT cancel the running job
    const addTop = await request(app)
      .put(`/api/outfits/${outfitId}/slots/top`)
      .set('Authorization', 'Bearer token-user-a')
      .send({ productId: TOP_ID });
    expect(addTop.status).toBe(200);
    const activeAfterEdit = await renderStore.getActiveRender(outfitId);
    expect(activeAfterEdit?.jobId).toBe(render1.body.jobId);
    const job1State = await renderStore.getJobState(render1.body.jobId);
    expect(job1State?.status).toBe('queued');

    // New render request with different slots supersedes active pointer
    const render3 = await request(app)
      .post(`/api/outfits/${outfitId}/render`)
      .set('Authorization', 'Bearer token-user-a');
    expect(render3.status).toBe(202);
    expect(render3.body.deduped).toBe(false);
    expect(render3.body.jobId).not.toBe(render1.body.jobId);
    expect((await renderStore.getActiveRender(outfitId))?.jobId).toBe(render3.body.jobId);
  });

  it('rejects cross-user outfit/product/job access and enforces DAILY_LIMIT_REACHED and TRYON_ENABLED', async () => {
    let tryonEnabled = true;
    const { app, profileRows, productRows, usageLogs } = createTestHarness({
      dailyLimit: 2,
      isTryonEnabled: () => tryonEnabled,
    });
    seedConsentedUsers(profileRows);
    seedProducts(productRows);
    const avatarId = await createAvatarForUserA(app);

    const outfitRes = await request(app)
      .post('/api/outfits')
      .set('Authorization', 'Bearer token-user-a')
      .send({ avatarId });
    const outfitId = outfitRes.body.outfit.id as string;

    // User A cannot use User B's product
    const useOtherProduct = await request(app)
      .put(`/api/outfits/${outfitId}/slots/top`)
      .set('Authorization', 'Bearer token-user-a')
      .send({ productId: USER_B_TOP_ID });
    expect(useOtherProduct.status).toBe(404);

    await request(app)
      .put(`/api/outfits/${outfitId}/slots/top`)
      .set('Authorization', 'Bearer token-user-a')
      .send({ productId: TOP_ID });

    // Kill switch blocks render with 503
    tryonEnabled = false;
    const disabledRes = await request(app)
      .post(`/api/outfits/${outfitId}/render`)
      .set('Authorization', 'Bearer token-user-a');
    expect(disabledRes.status).toBe(503);
    expect(disabledRes.body.code).toBe('TRYON_DISABLED');
    tryonEnabled = true;

    // Daily limit returns 429 with resetsAt
    const nowIso = new Date().toISOString();
    usageLogs.push(
      { userId: 'user-a', action: TRYON_STEP_ACTION, createdAt: nowIso },
      { userId: 'user-a', action: TRYON_STEP_ACTION, createdAt: nowIso },
    );
    const limitRes = await request(app)
      .post(`/api/outfits/${outfitId}/render`)
      .set('Authorization', 'Bearer token-user-a');
    expect(limitRes.status).toBe(429);
    expect(limitRes.body.code).toBe('DAILY_LIMIT_REACHED');
    expect(limitRes.body.resetsAt).toBeTruthy();

    // Reset limit, enqueue job, verify User B cannot read User A's job snapshot or SSE stream
    usageLogs.length = 0;
    const renderRes = await request(app)
      .post(`/api/outfits/${outfitId}/render`)
      .set('Authorization', 'Bearer token-user-a');
    expect(renderRes.status).toBe(202);
    const jobId = renderRes.body.jobId as string;

    const snapshotA = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set('Authorization', 'Bearer token-user-a');
    expect(snapshotA.status).toBe(200);

    const snapshotB = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set('Authorization', 'Bearer token-user-b');
    expect(snapshotB.status).toBe(404);

    const eventsB = await request(app)
      .get(`/api/jobs/${jobId}/events`)
      .set('Authorization', 'Bearer token-user-b');
    expect(eventsB.status).toBe(404);
  });

  it('replays SSE events from ?since= without duplicates, enforces 3-stream cap, and unsubscribes on close', async () => {
    const { app, profileRows, productRows, renderStore, unsubscribeSpies } = createTestHarness();
    seedConsentedUsers(profileRows);
    seedProducts(productRows);

    const jobId = '40000000-0000-4000-8000-000000000001';
    const jobData: RenderJobData = {
      jobId,
      userId: 'user-a',
      outfitId: 'outfit-sse',
      avatarId: 'avatar-sse',
      avatarAssetKey: 'f_slim_tone1_hair1',
      avatarBaseImagePath: 'f_slim_tone1_hair1.png',
      providerName: 'mock',
      renderSignature: 'sig-sse',
      steps: [
        {
          index: 1,
          slot: 'top',
          kind: 'ai',
          productId: TOP_ID,
          productImagePath: `user-a/${TOP_ID}.png`,
          cacheKey: 'cache-1',
        },
      ],
    };
    await renderStore.setJobState(createInitialJobState(jobData));
    await emitJobEvent(renderStore, jobId, { type: 'job_started', total: 1 });
    await emitJobEvent(renderStore, jobId, { type: 'step_started', index: 1, slot: 'top' });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Unexpected server address');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // Connect SSE with ?since=1 -> should replay only seq 2 (not seq 1!), then stream seq 3 & 4
      const controller = new AbortController();
      const response = await fetch(`${baseUrl}/api/jobs/${jobId}/events?since=1`, {
        headers: { Authorization: 'Bearer token-user-a' },
        signal: controller.signal,
      });
      expect(response.status).toBe(200);

      // Open 3 more concurrent streams while first is open -> 4th must get 429
      const c2 = new AbortController();
      const c3 = new AbortController();
      const r2 = await fetch(`${baseUrl}/api/jobs/${jobId}/events?since=2`, {
        headers: { Authorization: 'Bearer token-user-a' },
        signal: c2.signal,
      });
      const r3 = await fetch(`${baseUrl}/api/jobs/${jobId}/events?since=2`, {
        headers: { Authorization: 'Bearer token-user-a' },
        signal: c3.signal,
      });
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(200);

      const r4 = await fetch(`${baseUrl}/api/jobs/${jobId}/events?since=2`, {
        headers: { Authorization: 'Bearer token-user-a' },
      });
      expect(r4.status).toBe(429);

      // Emit completion events -> streams deliver seq 3 & 4 and close + unsubscribe cleanly
      await emitJobEvent(renderStore, jobId, {
        type: 'step_done',
        index: 1,
        slot: 'top',
        imagePath: 'user-a/cache-1.webp',
        cached: false,
      });
      await emitJobEvent(renderStore, jobId, {
        type: 'job_done',
        imagePath: 'user-a/cache-1.webp',
      });

      const bodyText = await response.text();
      await r2.text();
      await r3.text();

      const parsedEvents: RenderEvent[] = bodyText
        .split('\n\n')
        .filter((chunk) => chunk.includes('data: '))
        .map((chunk) => {
          const dataLine = chunk.split('\n').find((l) => l.startsWith('data: '))!;
          return JSON.parse(dataLine.slice(6)) as RenderEvent;
        });

      expect(parsedEvents.map((e) => e.seq)).toEqual([2, 3, 4]);
      expect(parsedEvents[1].type).toBe('step_done');
      expect(parsedEvents[2].type).toBe('job_done');

      // Every SSE subscriber was unsubscribed cleanly on stream completion
      expect(unsubscribeSpies.length).toBe(3);
      for (const spy of unsubscribeSpies) {
        expect(spy).toHaveBeenCalled();
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
