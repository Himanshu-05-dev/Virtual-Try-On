import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvatarRecord } from '@tryon/shared';
import { createLogger } from '../../lib/logger.js';
import { syncAvatarAssets } from '../../scripts/sync-avatar-assets.js';
import {
  AvatarLimitError,
  AvatarManifestSchema,
  createAvatar,
  createAvatarSchemas,
  deleteAvatar,
  getAvatar,
  getCatalog,
  getPreviewPath,
  listAvatars,
  loadAvatarManifest,
  previewAvatar,
  resolveBaseAsset,
  suggestBodyType,
  updateAvatar,
  type AvatarClient,
  type AvatarInsertPayload,
  type AvatarManifest,
  type AvatarQueryResult,
  type AvatarUpdatePayload,
} from './index.js';

/**
 * App-level simulation of Postgres RLS for offline avatar tests.
 * Real PostgreSQL RLS policies in supabase/migrations/0002_create_avatars.sql
 * must be verified manually against Supabase.
 */
class InMemoryRlsSimulatedAvatarStore {
  private readonly rows = new Map<string, AvatarRecord>();
  private nextId = 1;

  forAuthenticatedUser(
    authUid: string,
    signedUrlResolver: (previewPath: string) => string | null = (p) =>
      `https://signed.example/${p}`,
  ): AvatarClient {
    return {
      countByUserId: async (userId: string): Promise<AvatarQueryResult<number>> => {
        if (userId !== authUid) return { data: 0, error: null };
        let count = 0;
        for (const row of this.rows.values()) {
          if (row.user_id === userId) count++;
        }
        return { data: count, error: null };
      },

      listByUserId: async (userId: string): Promise<AvatarQueryResult<AvatarRecord[]>> => {
        if (userId !== authUid) return { data: [], error: null };
        const result = Array.from(this.rows.values())
          .filter((r) => r.user_id === userId)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((r) => ({ ...r }));
        return { data: result, error: null };
      },

      getById: async (userId: string, id: string): Promise<AvatarQueryResult<AvatarRecord>> => {
        if (userId !== authUid) return { data: null, error: null };
        const row = this.rows.get(id);
        if (!row || row.user_id !== authUid) return { data: null, error: null };
        return { data: { ...row }, error: null };
      },

      insert: async (payload: AvatarInsertPayload): Promise<AvatarQueryResult<AvatarRecord>> => {
        if (payload.user_id !== authUid) {
          return {
            data: null,
            error: { message: 'new row violates row-level security policy (simulated)' },
          };
        }
        const id = `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, '0')}`;
        const row: AvatarRecord = {
          id,
          ...payload,
          created_at: new Date(Date.now() + this.nextId).toISOString(),
        };
        this.rows.set(id, row);
        return { data: { ...row }, error: null };
      },

      updateById: async (
        userId: string,
        id: string,
        patch: AvatarUpdatePayload,
      ): Promise<AvatarQueryResult<AvatarRecord>> => {
        if (userId !== authUid) return { data: null, error: null };
        const existing = this.rows.get(id);
        if (!existing || existing.user_id !== authUid) {
          return { data: null, error: null };
        }
        const updated: AvatarRecord = { ...existing, ...patch };
        this.rows.set(id, updated);
        return { data: { ...updated }, error: null };
      },

      deleteById: async (userId: string, id: string): Promise<AvatarQueryResult<boolean>> => {
        if (userId !== authUid) return { data: false, error: null };
        const existing = this.rows.get(id);
        if (!existing || existing.user_id !== authUid) {
          return { data: false, error: null };
        }
        this.rows.delete(id);
        return { data: true, error: null };
      },

      createPreviewSignedUrl: async (previewPath: string) => signedUrlResolver(previewPath),
    };
  }
}

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('avatar manifest and catalog', () => {
  it('validates the committed 18-asset manifest.json with expected metadata', () => {
    const manifest = loadAvatarManifest();
    expect(manifest.assets).toHaveLength(18);
    expect(manifest.assets.every((a) => !a.isPlaceholder)).toBe(true);
    expect(manifest.assets.every((a) => !a.anchorsVerified)).toBe(true);
    expect(manifest.assets.every((a) => a.earsVisible)).toBe(true);

    const catalog = getCatalog(manifest);
    expect(catalog.genders.map((g) => g.value)).toEqual(['female', 'male']);
    expect(catalog.bodyTypes.map((b) => b.value)).toEqual(['slim', 'average', 'heavy']);
    expect(catalog.skinTones).toEqual([
      { value: 'tone1', label: 'Fair', swatchColor: '#F3D2C1' },
      { value: 'tone3', label: 'Wheatish', swatchColor: '#C68B59' },
      { value: 'tone5', label: 'Deep', swatchColor: '#6F432A' },
    ]);
    expect(catalog.hairStyles).toEqual([{ value: 'hair1', label: 'Default' }]);
    expect(catalog.hairColors).toEqual([
      { value: 'black', label: 'Black', swatchColor: '#1C1917' },
    ]);
  });

  it('rejects manifest with out-of-range anchor coordinates or duplicate keys', () => {
    const base = loadAvatarManifest();
    const brokenAnchor: AvatarManifest = {
      ...base,
      assets: [
        {
          ...base.assets[0],
          anchors: {
            ...base.assets[0].anchors,
            eyes: { x: 1.5, y: 0.1, width: 0.12, rotation: 0 },
          },
        },
        ...base.assets.slice(1),
      ],
    };
    expect(() => AvatarManifestSchema.parse(brokenAnchor)).toThrow();

    const duplicateKey: AvatarManifest = {
      ...base,
      assets: [base.assets[0], { ...base.assets[1], key: base.assets[0].key }],
    };
    expect(() => AvatarManifestSchema.parse(duplicateKey)).toThrow(/Duplicate asset key/);
  });

  it('resolves assets across all 4 fallback tiers', () => {
    const manifest = loadAvatarManifest();

    const exact = resolveBaseAsset(manifest, {
      gender: 'female',
      bodyType: 'slim',
      skinTone: 'tone1',
      hairStyle: 'hair1',
      hairColor: 'black',
    });
    expect(exact.fallbackTier).toBe('exact');
    expect(exact.asset.key).toBe('f_slim_tone1_hair1');

    const defaultHair = resolveBaseAsset(manifest, {
      gender: 'female',
      bodyType: 'slim',
      skinTone: 'tone1',
      hairStyle: 'hair_missing',
      hairColor: 'blonde',
    });
    expect(defaultHair.fallbackTier).toBe('default_hair');
    expect(defaultHair.asset.key).toBe('f_slim_tone1_hair1');

    const bodyTypeOnly = resolveBaseAsset(manifest, {
      gender: 'male',
      bodyType: 'heavy',
      skinTone: 'tone_missing',
    });
    expect(bodyTypeOnly.fallbackTier).toBe('body_type');
    expect(bodyTypeOnly.asset.key).toBe('m_heavy_tone3_hair1');

    const genderDefault = resolveBaseAsset(manifest, {
      gender: 'male',
      bodyType: 'athletic',
      skinTone: 'tone_missing',
    });
    expect(genderDefault.fallbackTier).toBe('gender_default');
    expect(genderDefault.asset.key).toBe('m_average_tone3_hair1');
  });
});

describe('manifest-derived schemas and BMI bodyType suggestion', () => {
  it('rejects athletic and unknown options while validating measurement bounds', () => {
    const manifest = loadAvatarManifest();
    const schemas = createAvatarSchemas(manifest);

    expect(
      schemas.createSchema.safeParse({
        gender: 'female',
        bodyType: 'athletic',
        skinTone: 'tone1',
        heightCm: 165,
        weightKg: 60,
      }).success,
    ).toBe(false);

    expect(
      schemas.createSchema.safeParse({
        gender: 'female',
        bodyType: 'slim',
        skinTone: 'tone2',
        heightCm: 165,
        weightKg: 60,
      }).success,
    ).toBe(false);

    expect(
      schemas.createSchema.safeParse({
        gender: 'female',
        bodyType: 'slim',
        skinTone: 'tone1',
        heightCm: 119,
        weightKg: 60,
      }).success,
    ).toBe(false);

    expect(
      schemas.createSchema.safeParse({
        gender: 'female',
        bodyType: 'slim',
        skinTone: 'tone1',
        heightCm: 165,
        weightKg: 201,
      }).success,
    ).toBe(false);

    const valid = schemas.createSchema.parse({
      gender: 'female',
      bodyType: 'slim',
      skinTone: 'tone1',
      heightCm: 165,
      weightKg: 55,
      chestCm: 86,
    });
    expect(valid.hairStyle).toBe('hair1');
    expect(valid.hairColor).toBe('black');
  });

  it('suggests neutral body types from height and weight using only catalog options', () => {
    expect(suggestBodyType(175, 55, ['slim', 'average', 'heavy'])).toBe('slim');
    expect(suggestBodyType(170, 65, ['slim', 'average', 'heavy'])).toBe('average');
    expect(suggestBodyType(165, 85, ['slim', 'average', 'heavy'])).toBe('heavy');
  });
});

describe('avatar service (app-level RLS simulation)', () => {
  it('returns preview signed URL for previews/{key}.webp and falls back cleanly if missing', async () => {
    const manifest = loadAvatarManifest();
    const store = new InMemoryRlsSimulatedAvatarStore();

    const withUrl = await previewAvatar(store.forAuthenticatedUser('user-a'), manifest, {
      gender: 'female',
      bodyType: 'slim',
      skinTone: 'tone1',
    });
    expect(withUrl.baseImagePath).toBe('f_slim_tone1_hair1.png');
    expect(withUrl.previewImagePath).toBe(getPreviewPath('f_slim_tone1_hair1'));
    expect(withUrl.imageUrl).toBe('https://signed.example/previews/f_slim_tone1_hair1.webp');
    expect(withUrl.isPlaceholder).toBe(false);

    const missingStorageFile = await previewAvatar(
      store.forAuthenticatedUser('user-a', () => null),
      manifest,
      {
        gender: 'female',
        bodyType: 'slim',
        skinTone: 'tone1',
      },
    );
    expect(missingStorageFile.imageUrl).toBeNull();
    expect(missingStorageFile.isPlaceholder).toBe(true);
  });

  it('enforces max 3 avatars per user and prevents cross-user access', async () => {
    const manifest = loadAvatarManifest();
    const store = new InMemoryRlsSimulatedAvatarStore();
    const clientA = store.forAuthenticatedUser('user-a');
    const clientB = store.forAuthenticatedUser('user-b');

    const baseInput = {
      gender: 'male' as const,
      bodyType: 'average',
      skinTone: 'tone3',
      heightCm: 175,
      weightKg: 70,
    };

    const a1 = await createAvatar(clientA, manifest, 'user-a', baseInput);
    const a2 = await createAvatar(clientA, manifest, 'user-a', baseInput);
    const a3 = await createAvatar(clientA, manifest, 'user-a', baseInput);

    await expect(createAvatar(clientA, manifest, 'user-a', baseInput)).rejects.toBeInstanceOf(
      AvatarLimitError,
    );

    // User B cannot see, update, or delete User A's avatars (app-level RLS simulation)
    await expect(listAvatars(clientB, manifest, 'user-b')).resolves.toEqual([]);
    await expect(getAvatar(clientB, manifest, 'user-b', a1.id)).resolves.toBeNull();
    await expect(
      updateAvatar(clientB, manifest, 'user-b', a1.id, { bodyType: 'heavy' }),
    ).resolves.toBeNull();
    await expect(deleteAvatar(clientB, 'user-b', a1.id)).resolves.toBe(false);

    // Deleting one lets User A create another
    await expect(deleteAvatar(clientA, 'user-a', a2.id)).resolves.toBe(true);
    const a4 = await createAvatar(clientA, manifest, 'user-a', baseInput);
    expect(a4.id).toBeTruthy();

    const listA = await listAvatars(clientA, manifest, 'user-a');
    expect(listA.map((x) => x.id).sort()).toEqual([a1.id, a3.id, a4.id].sort());
  });
});

describe('syncAvatarAssets validation and WebP preview generation', () => {
  async function createTestFixture(dimensions: Array<{ width: number; height: number }>) {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'avatar-sync-test-'));
    tempDirs.push(tmpDir);
    const imagesDir = path.join(tmpDir, 'images');
    await fs.mkdir(imagesDir, { recursive: true });

    const fullManifest = loadAvatarManifest();
    const subsetAssets = fullManifest.assets.slice(0, 2);
    // Keep one female and one male so manifest schema passes
    const female = fullManifest.assets.find((a) => a.gender === 'female')!;
    const male = fullManifest.assets.find((a) => a.gender === 'male')!;
    const selected = [female, male];
    void subsetAssets;

    const testManifest: AvatarManifest = {
      ...fullManifest,
      assets: selected,
    };

    const manifestPath = path.join(tmpDir, 'manifest.json');
    await fs.writeFile(manifestPath, JSON.stringify(testManifest));

    for (const [idx, entry] of selected.entries()) {
      const dim = dimensions[idx] ?? dimensions[0];
      const png = await sharp({
        create: {
          width: dim.width,
          height: dim.height,
          channels: 4,
          background: { r: 200, g: 180, b: 170, alpha: 1 },
        },
      })
        .png()
        .toBuffer();
      await fs.writeFile(path.join(imagesDir, entry.file), png);
    }

    return { manifestPath, imagesDir, selected };
  }

  it('validates identical 3:4 images and builds 768x1024 WebP previews in --dry-run mode', async () => {
    const { manifestPath, imagesDir } = await createTestFixture([
      { width: 120, height: 160 },
      { width: 120, height: 160 },
    ]);

    const logs: string[] = [];
    const result = await syncAvatarAssets({
      manifestPath,
      imagesDir,
      dryRun: true,
      log: (m) => logs.push(m),
    });

    expect(result.dryRun).toBe(true);
    expect(result.count).toBe(2);
    expect(result.sourceDimensions).toEqual({ width: 120, height: 160 });
    expect(result.items[0].previewPath).toMatch(/^previews\/.+\.webp$/);
    expect(result.items[0].previewBytes).toBeGreaterThan(0);
    expect(logs.every((l) => l.startsWith('[dry-run]'))).toBe(true);
  });

  it('fails if any image does not have a 3:4 aspect ratio', async () => {
    const { manifestPath, imagesDir } = await createTestFixture([
      { width: 120, height: 120 },
      { width: 120, height: 120 },
    ]);

    await expect(
      syncAvatarAssets({ manifestPath, imagesDir, dryRun: true, log: vi.fn() }),
    ).rejects.toThrow(/aspect ratio/i);
  });

  it('fails if source images do not all have identical dimensions', async () => {
    const { manifestPath, imagesDir } = await createTestFixture([
      { width: 120, height: 160 },
      { width: 240, height: 320 },
    ]);

    await expect(
      syncAvatarAssets({ manifestPath, imagesDir, dryRun: true, log: vi.fn() }),
    ).rejects.toThrow(/Dimension mismatch/i);
  });

  it('uploads both original PNG and 768x1024 WebP preview when dryRun is false', async () => {
    const { manifestPath, imagesDir, selected } = await createTestFixture([
      { width: 120, height: 160 },
      { width: 120, height: 160 },
    ]);

    const uploads: Array<{ objectPath: string; contentType: string; size: number }> = [];
    const result = await syncAvatarAssets({
      manifestPath,
      imagesDir,
      dryRun: false,
      log: vi.fn(),
      uploader: {
        upload: async (objectPath, body, contentType) => {
          if (contentType === 'image/webp') {
            const meta = await sharp(body).metadata();
            expect(meta.width).toBe(768);
            expect(meta.height).toBe(1024);
            expect(meta.format).toBe('webp');
          }
          uploads.push({ objectPath, contentType, size: body.byteLength });
          return { error: null };
        },
      },
    });

    expect(result.count).toBe(2);
    expect(uploads).toHaveLength(4);
    expect(uploads.map((u) => u.objectPath)).toEqual([
      selected[0].file,
      `previews/${selected[0].key}.webp`,
      selected[1].file,
      `previews/${selected[1].key}.webp`,
    ]);
  });
});

describe('logger measurement & signed URL redaction', () => {
  it('redacts raw body measurements and signed image URLs', () => {
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString());
        callback();
      },
    });

    const testLogger = createLogger(stream);
    testLogger.level = 'info';
    testLogger.info(
      {
        heightCm: 172,
        weightKg: 68,
        chest_cm: 94,
        signedUrl: 'https://secret-signed.example/token=abc',
        imageUrl: 'https://secret-image.example/token=xyz',
      },
      'avatar audit',
    );

    const output = chunks.join('');
    expect(output).not.toContain('172');
    expect(output).not.toContain('secret-signed.example');
    expect(output).not.toContain('secret-image.example');
    expect(output).toContain('[REDACTED]');
  });
});
