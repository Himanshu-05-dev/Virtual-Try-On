import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { z } from 'zod';
import type { ProductCategory } from '@tryon/shared';
import { getConfig } from '../config.js';
import { assertUserStoragePath, createSupabaseAdmin } from '../lib/supabase.js';

export const PRODUCTS_BUCKET = 'products';

export interface DummyProductTemplate {
  category: ProductCategory;
  title: string;
  sourceUrl: string;
  accentColor: string;
  shapeSvg: string;
}

export const DEV_DUMMY_PRODUCTS: readonly DummyProductTemplate[] = [
  {
    category: 'top',
    title: 'Dev Dummy T-Shirt',
    sourceUrl: 'dev://seed/top',
    accentColor: '#3b82f6',
    shapeSvg:
      '<path d="M234 260 L300 220 L350 250 Q384 275 418 250 L468 220 L534 260 L584 370 L504 410 L484 350 L484 740 L284 740 L284 350 L264 410 L184 370 Z" fill="#3b82f6" stroke="#1d4ed8" stroke-width="8"/>',
  },
  {
    category: 'bottom',
    title: 'Dev Dummy Jeans',
    sourceUrl: 'dev://seed/bottom',
    accentColor: '#1e3a8a',
    shapeSvg:
      '<path d="M264 240 L504 240 L524 820 L414 820 L384 480 L354 820 L244 820 Z" fill="#1e40af" stroke="#172554" stroke-width="8"/>',
  },
  {
    category: 'dress',
    title: 'Dev Dummy Dress',
    sourceUrl: 'dev://seed/dress',
    accentColor: '#ec4899',
    shapeSvg:
      '<path d="M300 220 L345 220 Q384 260 423 220 L468 220 L484 420 L584 820 L184 820 L284 420 Z" fill="#db2777" stroke="#9d174d" stroke-width="8"/>',
  },
  {
    category: 'outer',
    title: 'Dev Dummy Jacket',
    sourceUrl: 'dev://seed/outer',
    accentColor: '#059669',
    shapeSvg:
      '<path d="M224 250 L314 210 L384 270 L454 210 L544 250 L604 430 L514 460 L494 370 L494 750 L274 750 L274 370 L254 460 L164 430 Z" fill="#059669" stroke="#065f46" stroke-width="8"/>',
  },
  {
    category: 'eyes',
    title: 'Dev Dummy Sunglasses',
    sourceUrl: 'dev://seed/eyes',
    accentColor: '#111827',
    shapeSvg:
      '<g fill="#111827" stroke="#f59e0b" stroke-width="8"><rect x="160" y="420" width="180" height="110" rx="28"/><rect x="428" y="420" width="180" height="110" rx="28"/><line x1="340" y1="455" x2="428" y2="455" stroke-width="14"/></g>',
  },
];

export async function generateDummyProductImage(
  template: DummyProductTemplate,
): Promise<{ buffer: Buffer; imageHash: string }> {
  const isAccessory = template.category === 'eyes';
  const background = isAccessory
    ? `<rect width="768" height="1024" fill="none"/>`
    : `<rect width="768" height="1024" fill="#f8fafc"/>`;

  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024" viewBox="0 0 768 1024">
      ${background}
      ${template.shapeSvg}
      <rect x="144" y="880" width="480" height="76" rx="14" fill="#0f172a"/>
      <text x="384" y="925" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="30" font-weight="bold" fill="#f8fafc">${template.title}</text>
    </svg>`,
  );

  const buffer = await sharp(svg).png().toBuffer();
  const imageHash = createHash('sha256').update(buffer).digest('hex');
  return { buffer, imageHash };
}

export interface SeedProductsStore {
  verifyUserExists(userId: string): Promise<boolean>;
  uploadProductImage(objectPath: string, body: Buffer): Promise<void>;
  insertProductRow(row: {
    id: string;
    user_id: string;
    source_url: string;
    title: string;
    category: ProductCategory;
    image_path: string;
    image_hash: string;
  }): Promise<void>;
}

export interface SeedDevProductsOptions {
  userId: string;
  supabaseHost: string;
  nodeEnv: string;
  autoConfirm?: boolean;
  promptConfirm?: (question: string) => Promise<string>;
  store: SeedProductsStore;
  log?: (message: string) => void;
}

export interface SeedDevProductsResult {
  cancelled: boolean;
  seededCount: number;
  productIds: string[];
}

const uuidSchema = z.string().uuid();

export async function seedDevProducts(
  options: SeedDevProductsOptions,
): Promise<SeedDevProductsResult> {
  const log = options.log ?? ((msg: string) => console.log(msg));

  if (options.nodeEnv === 'production') {
    throw new Error('Refusing to run dev seed script when NODE_ENV=production');
  }

  const parsedUserId = uuidSchema.safeParse(options.userId);
  if (!parsedUserId.success) {
    throw new Error('A valid user UUID must be passed as the first argument');
  }
  const userId = parsedUserId.data;

  log(`Target Supabase host: ${options.supabaseHost}`);
  log(`Target user id:       ${userId}`);

  if (!options.autoConfirm) {
    if (!options.promptConfirm) {
      throw new Error('Confirmation prompt is required unless --yes is passed');
    }
    const answer = await options.promptConfirm(
      'Type "yes" to generate and insert 5 dev dummy products for this user: ',
    );
    if (answer.trim() !== 'yes') {
      log('Cancelled. No data was modified.');
      return { cancelled: true, seededCount: 0, productIds: [] };
    }
  }

  const exists = await options.store.verifyUserExists(userId);
  if (!exists) {
    throw new Error(`User ${userId} was not found in Supabase Auth`);
  }

  const productIds: string[] = [];

  for (const template of DEV_DUMMY_PRODUCTS) {
    const productId = randomUUID();
    const objectPath = assertUserStoragePath(userId, `${userId}/${productId}.png`);
    const { buffer, imageHash } = await generateDummyProductImage(template);

    await options.store.uploadProductImage(objectPath, buffer);
    await options.store.insertProductRow({
      id: productId,
      user_id: userId,
      source_url: template.sourceUrl,
      title: template.title,
      category: template.category,
      image_path: objectPath,
      image_hash: imageHash,
    });

    productIds.push(productId);
    log(`Seeded ${template.category}: ${template.title} -> ${objectPath}`);
  }

  return {
    cancelled: false,
    seededCount: productIds.length,
    productIds,
  };
}

export function parseSeedCliArgs(argv: readonly string[]): {
  userId: string;
  autoConfirm: boolean;
} {
  const args = argv.filter((arg) => arg !== '--');
  const autoConfirm = args.includes('--yes');
  const positional = args.filter((arg) => !arg.startsWith('--'));
  const userId = positional[0] ?? '';
  return { userId, autoConfirm };
}

async function runCli(): Promise<void> {
  const { userId, autoConfirm } = parseSeedCliArgs(process.argv.slice(2));
  const config = getConfig();
  const supabaseHost = new URL(config.SUPABASE_URL).host;
  const supabaseAdmin = createSupabaseAdmin(config.SUPABASE_URL, config.SUPABASE_SECRET_KEY);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const result = await seedDevProducts({
      userId,
      supabaseHost,
      nodeEnv: config.NODE_ENV,
      autoConfirm,
      promptConfirm: (q) => rl.question(q),
      store: {
        async verifyUserExists(id: string) {
          const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
          return !error && Boolean(data.user);
        },
        async uploadProductImage(objectPath: string, body: Buffer) {
          const { error } = await supabaseAdmin.storage
            .from(PRODUCTS_BUCKET)
            .upload(objectPath, body, { contentType: 'image/png', upsert: false });
          if (error) {
            throw new Error(`Storage upload failed for ${objectPath}: ${error.message}`);
          }
        },
        async insertProductRow(row) {
          const { error } = await supabaseAdmin.from('products').insert(row);
          if (error) {
            throw new Error(`DB insert failed for ${row.category}: ${error.message}`);
          }
        },
      },
    });

    if (!result.cancelled) {
      console.log(`Done: seeded ${result.seededCount} dev products.`);
    }
  } finally {
    rl.close();
  }
}

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : 'Seed script failed');
    process.exit(1);
  });
}
