import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import {
  DEV_DUMMY_PRODUCTS,
  generateDummyProductImage,
  parseSeedCliArgs,
  seedDevProducts,
  type SeedProductsStore,
} from './seed-dev-products.js';

const VALID_USER_ID = '11111111-1111-4111-8111-111111111111';

function createMockStore(): {
  store: SeedProductsStore;
  uploaded: string[];
  inserted: Array<{ user_id: string; category: string; image_path: string; image_hash: string }>;
} {
  const uploaded: string[] = [];
  const inserted: Array<{
    user_id: string;
    category: string;
    image_path: string;
    image_hash: string;
  }> = [];

  const store: SeedProductsStore = {
    verifyUserExists: vi.fn().mockResolvedValue(true),
    uploadProductImage: vi.fn().mockImplementation(async (objectPath: string) => {
      uploaded.push(objectPath);
    }),
    insertProductRow: vi.fn().mockImplementation(async (row) => {
      inserted.push({
        user_id: row.user_id,
        category: row.category,
        image_path: row.image_path,
        image_hash: row.image_hash,
      });
    }),
  };

  return { store, uploaded, inserted };
}

describe('seed-dev-products', () => {
  it('generates valid 768x1024 PNG images with sha256 hashes', async () => {
    for (const template of DEV_DUMMY_PRODUCTS) {
      const { buffer, imageHash } = await generateDummyProductImage(template);
      const meta = await sharp(buffer).metadata();
      expect(meta.format).toBe('png');
      expect(meta.width).toBe(768);
      expect(meta.height).toBe(1024);
      expect(imageHash).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('refuses to run in production or with invalid userId', async () => {
    const { store } = createMockStore();

    await expect(
      seedDevProducts({
        userId: VALID_USER_ID,
        supabaseHost: 'example.supabase.co',
        nodeEnv: 'production',
        autoConfirm: true,
        store,
        log: vi.fn(),
      }),
    ).rejects.toThrow(/production/i);

    await expect(
      seedDevProducts({
        userId: 'not-a-uuid',
        supabaseHost: 'example.supabase.co',
        nodeEnv: 'development',
        autoConfirm: true,
        store,
        log: vi.fn(),
      }),
    ).rejects.toThrow(/UUID/i);

    expect(store.verifyUserExists).not.toHaveBeenCalled();
  });

  it('prints target host + userId and aborts cleanly if confirmation is not "yes"', async () => {
    const { store, uploaded, inserted } = createMockStore();
    const logs: string[] = [];

    const result = await seedDevProducts({
      userId: VALID_USER_ID,
      supabaseHost: 'demo-proj.supabase.co',
      nodeEnv: 'development',
      promptConfirm: vi.fn().mockResolvedValue('no'),
      store,
      log: (m) => logs.push(m),
    });

    expect(result).toEqual({ cancelled: true, seededCount: 0, productIds: [] });
    expect(logs.join('\n')).toContain('demo-proj.supabase.co');
    expect(logs.join('\n')).toContain(VALID_USER_ID);
    expect(store.verifyUserExists).not.toHaveBeenCalled();
    expect(uploaded).toHaveLength(0);
    expect(inserted).toHaveLength(0);
  });

  it('uploads 5 dummy products strictly under {userId}/ when confirmed with --yes or "yes"', async () => {
    const { store, uploaded, inserted } = createMockStore();

    const result = await seedDevProducts({
      userId: VALID_USER_ID,
      supabaseHost: 'demo-proj.supabase.co',
      nodeEnv: 'development',
      autoConfirm: true,
      store,
      log: vi.fn(),
    });

    expect(result.cancelled).toBe(false);
    expect(result.seededCount).toBe(5);
    expect(uploaded).toHaveLength(5);
    expect(inserted).toHaveLength(5);
    for (const objectPath of uploaded) {
      expect(objectPath).toMatch(new RegExp(`^${VALID_USER_ID}/[0-9a-f-]+\\.png$`));
    }
    for (const row of inserted) {
      expect(row.user_id).toBe(VALID_USER_ID);
      expect(row.image_path.startsWith(`${VALID_USER_ID}/`)).toBe(true);
    }
  });

  it('parses userId and --yes flag from CLI args', () => {
    expect(parseSeedCliArgs([VALID_USER_ID])).toEqual({
      userId: VALID_USER_ID,
      autoConfirm: false,
    });
    expect(parseSeedCliArgs([VALID_USER_ID, '--yes'])).toEqual({
      userId: VALID_USER_ID,
      autoConfirm: true,
    });
    expect(parseSeedCliArgs(['--', '--yes', VALID_USER_ID])).toEqual({
      userId: VALID_USER_ID,
      autoConfirm: true,
    });
  });
});
