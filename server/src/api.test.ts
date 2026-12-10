import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from './api.js';

describe('GET /api/health', () => {
  it('returns 200 and only boolean fields when redis and db are healthy', async () => {
    const app = createApp({
      clientOrigin: 'http://localhost:5173',
      checkRedis: vi.fn().mockResolvedValue(true),
      checkDb: vi.fn().mockResolvedValue(true),
    });

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, redis: true, db: true });
    expect(Object.keys(res.body).sort()).toEqual(['db', 'ok', 'redis']);
  });

  it('returns 503 with ok: false when redis is down', async () => {
    const app = createApp({
      clientOrigin: 'http://localhost:5173',
      checkRedis: vi.fn().mockResolvedValue(false),
      checkDb: vi.fn().mockResolvedValue(true),
    });

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, redis: false, db: true });
    expect(Object.keys(res.body).sort()).toEqual(['db', 'ok', 'redis']);
  });

  it('handles rejected checks without leaking error details', async () => {
    const app = createApp({
      clientOrigin: 'http://localhost:5173',
      checkRedis: vi.fn().mockRejectedValue(new Error('secret-host:6379 refused')),
      checkDb: vi.fn().mockRejectedValue(new Error('secret-token invalid')),
    });

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, redis: false, db: false });
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });
});
