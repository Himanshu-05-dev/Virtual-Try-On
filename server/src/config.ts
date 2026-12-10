import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const emptyToUndefined = (val: unknown): unknown =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const envSchema = z.object({
  // Required in Phase 0A
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535)),
  CLIENT_ORIGIN: z.preprocess(emptyToUndefined, z.string().url()),
  SUPABASE_URL: z.preprocess(emptyToUndefined, z.string().url()),
  SUPABASE_ANON_KEY: z.preprocess(emptyToUndefined, z.string().min(1)),
  SUPABASE_SERVICE_ROLE_KEY: z.preprocess(emptyToUndefined, z.string().min(1)),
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
  TRYON_PROVIDER: z.preprocess(
    emptyToUndefined,
    z.enum(['mock', 'huggingface', 'replicate']).default('mock'),
  ),
  HF_SPACE_ID: z.preprocess(emptyToUndefined, z.string().min(1).default('yisol/IDM-VTON')),
  REPLICATE_API_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
  DAILY_TRYON_LIMIT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(10)),
  MAX_CLOTHING_ITEMS_PER_OUTFIT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(3),
  ),
});

export type AppConfig = z.infer<typeof envSchema>;

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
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
