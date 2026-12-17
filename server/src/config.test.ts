import { describe, expect, it } from 'vitest';
import { DEFAULT_CONSENT_POLICY_VERSION } from '@tryon/shared';
import { parseConfig } from './config.js';

const validPublishableEnv = {
  PORT: '4000',
  CLIENT_ORIGIN: 'http://localhost:5173',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
  SUPABASE_SECRET_KEY: 'sb_secret_example',
  REDIS_URL: 'redis://localhost:6379',
};

const validLegacyEnv = {
  PORT: '4000',
  CLIENT_ORIGIN: 'http://localhost:5173',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  REDIS_URL: 'redis://localhost:6379',
};

describe('parseConfig', () => {
  it('parses current publishable/secret keys and applies defaults for optional vars', () => {
    const cfg = parseConfig(validPublishableEnv);
    expect(cfg.PORT).toBe(4000);
    expect(cfg.NODE_ENV).toBe('development');
    expect(cfg.SUPABASE_PUBLISHABLE_KEY).toBe('sb_publishable_example');
    expect(cfg.SUPABASE_SECRET_KEY).toBe('sb_secret_example');
    expect(cfg.TRYON_ENABLED).toBe(true);
    expect(cfg.TRYON_PROVIDER).toBe('mock');
    expect(cfg.MOCK_FAIL_RATE).toBe(0);
    expect(cfg.MOCK_DELAY_MS).toBe(1500);
    expect(cfg.WORKER_CONCURRENCY).toBe(2);
    expect(cfg.HF_SPACE_ID).toBe('yisol/IDM-VTON');
    expect(cfg.DAILY_TRYON_LIMIT).toBe(10);
    expect(cfg.MAX_CLOTHING_ITEMS_PER_OUTFIT).toBe(3);
    expect(cfg.CONSENT_POLICY_VERSION).toBe(DEFAULT_CONSENT_POLICY_VERSION);
  });

  it('supports legacy SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY fallback', () => {
    const cfg = parseConfig(validLegacyEnv);
    expect(cfg.SUPABASE_PUBLISHABLE_KEY).toBe('anon-key');
    expect(cfg.SUPABASE_SECRET_KEY).toBe('service-role-key');
  });

  it.each(['PORT', 'CLIENT_ORIGIN', 'SUPABASE_URL', 'REDIS_URL'] as const)(
    'fails fast when required variable %s is missing',
    (key) => {
      const env: Record<string, string | undefined> = { ...validPublishableEnv };
      delete env[key];
      expect(() => parseConfig(env)).toThrowError(new RegExp(key));
    },
  );

  it('fails fast when neither publishable nor legacy anon key is provided', () => {
    const env: Record<string, string | undefined> = { ...validPublishableEnv };
    delete env.SUPABASE_PUBLISHABLE_KEY;
    expect(() => parseConfig(env)).toThrowError(/SUPABASE_PUBLISHABLE_KEY/);
  });

  it('fails fast when neither secret nor legacy service_role key is provided', () => {
    const env: Record<string, string | undefined> = { ...validPublishableEnv };
    delete env.SUPABASE_SECRET_KEY;
    expect(() => parseConfig(env)).toThrowError(/SUPABASE_SECRET_KEY/);
  });

  it('rejects invalid REDIS_URL scheme', () => {
    expect(() =>
      parseConfig({ ...validPublishableEnv, REDIS_URL: 'http://localhost:6379' }),
    ).toThrowError(/REDIS_URL/);
  });

  it('rejects out-of-range MOCK_FAIL_RATE and parses TRYON_ENABLED', () => {
    expect(() => parseConfig({ ...validPublishableEnv, MOCK_FAIL_RATE: '1.5' })).toThrowError(
      /MOCK_FAIL_RATE/,
    );
    expect(parseConfig({ ...validPublishableEnv, TRYON_ENABLED: 'false' }).TRYON_ENABLED).toBe(
      false,
    );
    expect(
      parseConfig({ ...validPublishableEnv, WORKER_CONCURRENCY: '3' }).WORKER_CONCURRENCY,
    ).toBe(3);
  });
});
