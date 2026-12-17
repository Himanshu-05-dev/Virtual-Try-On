import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { DEFAULT_CONSENT_POLICY_VERSION } from '@tryon/shared';

const emptyToUndefined = (val: unknown): unknown =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const optionalBooleanString = z.preprocess((val) => {
  const cleaned = emptyToUndefined(val);
  if (cleaned === undefined) return undefined;
  if (typeof cleaned === 'boolean') return cleaned;
  if (typeof cleaned === 'string') {
    const lower = cleaned.trim().toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
  }
  return cleaned;
}, z.boolean().default(true));

const optionalNonEmptyString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

const envSchema = z
  .object({
    // Required in Phase 0A / 0B
    PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535)),
    CLIENT_ORIGIN: z.preprocess(emptyToUndefined, z.string().url()),
    SUPABASE_URL: z.preprocess(emptyToUndefined, z.string().url()),
    // Current Supabase key names (Publishable / Secret) with fallback to legacy anon / service_role
    SUPABASE_PUBLISHABLE_KEY: optionalNonEmptyString,
    SUPABASE_ANON_KEY: optionalNonEmptyString,
    SUPABASE_SECRET_KEY: optionalNonEmptyString,
    SUPABASE_SERVICE_ROLE_KEY: optionalNonEmptyString,
    REDIS_URL: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .min(1)
        .refine((v) => v.startsWith('redis://') || v.startsWith('rediss://'), {
          message: 'REDIS_URL must start with redis:// or rediss://',
        }),
    ),

    // Optional with defaults
    NODE_ENV: z.preprocess(
      emptyToUndefined,
      z.enum(['development', 'test', 'production']).default('development'),
    ),
    TRYON_ENABLED: optionalBooleanString,
    TRYON_PROVIDER: z.preprocess(
      emptyToUndefined,
      z.enum(['mock', 'huggingface', 'replicate']).default('mock'),
    ),
    MOCK_FAIL_RATE: z.preprocess(emptyToUndefined, z.coerce.number().min(0).max(1).default(0)),
    MOCK_DELAY_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(60000).default(1500),
    ),
    WORKER_CONCURRENCY: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(10).default(2),
    ),
    HF_SPACE_ID: z.preprocess(emptyToUndefined, z.string().min(1).default('yisol/IDM-VTON')),
    REPLICATE_API_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
    DAILY_TRYON_LIMIT: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().positive().default(10),
    ),
    MAX_CLOTHING_ITEMS_PER_OUTFIT: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().positive().default(3),
    ),
    CONSENT_POLICY_VERSION: z.preprocess(
      emptyToUndefined,
      z.string().min(1).default(DEFAULT_CONSENT_POLICY_VERSION),
    ),
  })
  .superRefine((data, ctx) => {
    if (!data.SUPABASE_PUBLISHABLE_KEY && !data.SUPABASE_ANON_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SUPABASE_PUBLISHABLE_KEY'],
        message: 'Required (provide SUPABASE_PUBLISHABLE_KEY or legacy SUPABASE_ANON_KEY)',
      });
    }
    if (!data.SUPABASE_SECRET_KEY && !data.SUPABASE_SERVICE_ROLE_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SUPABASE_SECRET_KEY'],
        message: 'Required (provide SUPABASE_SECRET_KEY or legacy SUPABASE_SERVICE_ROLE_KEY)',
      });
    }
  });

export type AppConfig = Omit<
  z.infer<typeof envSchema>,
  'SUPABASE_PUBLISHABLE_KEY' | 'SUPABASE_SECRET_KEY'
> & {
  SUPABASE_PUBLISHABLE_KEY: string;
  SUPABASE_SECRET_KEY: string;
};

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const parsed = result.data;
  return {
    ...parsed,
    SUPABASE_PUBLISHABLE_KEY: (parsed.SUPABASE_PUBLISHABLE_KEY ?? parsed.SUPABASE_ANON_KEY)!,
    SUPABASE_SECRET_KEY: (parsed.SUPABASE_SECRET_KEY ?? parsed.SUPABASE_SERVICE_ROLE_KEY)!,
  };
}

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (cachedConfig) {
    return cachedConfig;
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const rootEnvPath = path.resolve(currentDir, '../../.env');
  dotenv.config({ path: rootEnvPath });

  cachedConfig = parseConfig(process.env);
  return cachedConfig;
}
