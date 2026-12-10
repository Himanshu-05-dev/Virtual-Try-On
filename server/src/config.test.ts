import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.js';

const validEnv = {
  PORT: '4000',
  CLIENT_ORIGIN: 'http://localhost:5173',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  REDIS_URL: 'redis://localhost:6379',
};

describe('parseConfig', () => {
  it('parses valid required env and applies defaults for optional vars', () => {
    const cfg = parseConfig(validEnv);
    expect(cfg.PORT).toBe(4000);
    expect(cfg.NODE_ENV).toBe('development');
    expect(cfg.TRYON_PROVIDER).toBe('mock');
    expect(cfg.HF_SPACE_ID).toBe('yisol/IDM-VTON');
    expect(cfg.DAILY_TRYON_LIMIT).toBe(10);
    expect(cfg.MAX_CLOTHING_ITEMS_PER_OUTFIT).toBe(3);
  });

  it.each([
    'PORT',
    'CLIENT_ORIGIN',
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'REDIS_URL',
  ] as const)('fails fast when required variable %s is missing', (key) => {
    const env = { ...validEnv };
    delete env[key];
    expect(() => parseConfig(env)).toThrowError(new RegExp(key));
  });

  it('rejects invalid REDIS_URL scheme', () => {
    expect(() => parseConfig({ ...validEnv, REDIS_URL: 'http://localhost:6379' })).toThrowError(
      /REDIS_URL/,
    );
  });
});
