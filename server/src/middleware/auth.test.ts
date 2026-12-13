import { Writable } from 'node:stream';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../lib/logger.js';
import { createRequireUser, createSupabaseTokenVerifier, type ClaimsAuthClient } from './auth.js';

function createMockResponse() {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  return { status, json } as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
}

describe('createSupabaseTokenVerifier', () => {
  it('accepts a verified JWT with non-empty sub and role === "authenticated"', async () => {
    const authClient: ClaimsAuthClient = {
      getClaims: vi.fn().mockResolvedValue({
        data: {
          claims: {
            sub: 'user-123',
            role: 'authenticated',
            email: 'shopper@example.com',
          },
          header: { alg: 'ES256', typ: 'JWT' },
          signature: new Uint8Array(),
        },
        error: null,
      }),
    };

    const verify = createSupabaseTokenVerifier(authClient);
    const user = await verify('valid.jwt.token');

    expect(authClient.getClaims).toHaveBeenCalledWith('valid.jwt.token');
    expect(user).toEqual({ id: 'user-123', email: 'shopper@example.com' });
  });

  it('rejects anon-role JWT tokens', async () => {
    const authClient: ClaimsAuthClient = {
      getClaims: vi.fn().mockResolvedValue({
        data: {
          claims: {
            sub: 'user-123',
            role: 'anon',
          },
          header: { alg: 'HS256', typ: 'JWT' },
          signature: new Uint8Array(),
        },
        error: null,
      }),
    };

    const verify = createSupabaseTokenVerifier(authClient);
    await expect(verify('legacy.anon.jwt')).resolves.toBeNull();
  });

  it('rejects service_role JWT tokens', async () => {
    const authClient: ClaimsAuthClient = {
      getClaims: vi.fn().mockResolvedValue({
        data: {
          claims: {
            sub: 'user-123',
            role: 'service_role',
          },
          header: { alg: 'HS256', typ: 'JWT' },
          signature: new Uint8Array(),
        },
        error: null,
      }),
    };

    const verify = createSupabaseTokenVerifier(authClient);
    await expect(verify('legacy.service.jwt')).resolves.toBeNull();
  });

  it('rejects sb_publishable_ and sb_secret_ API keys without calling getClaims', async () => {
    const getClaims = vi.fn();
    const verify = createSupabaseTokenVerifier({ getClaims });

    await expect(verify('sb_publishable_12345')).resolves.toBeNull();
    await expect(verify('sb_secret_12345')).resolves.toBeNull();
    expect(getClaims).not.toHaveBeenCalled();
  });

  it('rejects tokens with empty or missing sub claim', async () => {
    const authClient: ClaimsAuthClient = {
      getClaims: vi.fn().mockResolvedValue({
        data: {
          claims: {
            sub: '   ',
            role: 'authenticated',
          },
          header: { alg: 'ES256', typ: 'JWT' },
          signature: new Uint8Array(),
        },
        error: null,
      }),
    };

    const verify = createSupabaseTokenVerifier(authClient);
    await expect(verify('empty.sub.jwt')).resolves.toBeNull();
  });

  it('rejects when getClaims returns an error', async () => {
    const authClient: ClaimsAuthClient = {
      getClaims: vi.fn().mockResolvedValue({
        data: null,
        error: new Error('Invalid JWT'),
      }),
    };

    const verify = createSupabaseTokenVerifier(authClient);
    await expect(verify('bad.jwt')).resolves.toBeNull();
  });
});

describe('createRequireUser', () => {
  it('returns 401 when authorization header is missing or not Bearer', async () => {
    const verifyToken = vi.fn();
    const middleware = createRequireUser(verifyToken);

    const reqMissing = { headers: {} } as Request;
    const resMissing = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;
    await middleware(reqMissing, resMissing, next);
    expect(resMissing.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();

    const reqBasic = { headers: { authorization: 'Basic abc123' } } as Request;
    const resBasic = createMockResponse();
    await middleware(reqBasic, resBasic, next);
    expect(resBasic.status).toHaveBeenCalledWith(401);
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it('returns 401 when token verification returns null', async () => {
    const middleware = createRequireUser(vi.fn().mockResolvedValue(null));
    const req = { headers: { authorization: 'Bearer anon-token' } } as Request;
    const res = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('attaches req.user and req.accessToken and calls next for valid tokens', async () => {
    const middleware = createRequireUser(
      vi.fn().mockResolvedValue({ id: 'user-a', email: 'a@example.com' }),
    );
    const req = { headers: { authorization: 'Bearer valid-jwt' } } as Request;
    const res = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(req, res, next);
    expect(req.user).toEqual({ id: 'user-a', email: 'a@example.com' });
    expect(req.accessToken).toBe('valid-jwt');
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('logger redaction', () => {
  it('redacts authorization headers, cookies, and tokens from pino output', () => {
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
        req: {
          headers: {
            authorization: 'Bearer super-secret-jwt',
            cookie: 'session=secret-cookie',
          },
        },
        authorization: 'Bearer top-level-secret',
        cookies: 'sb-token=xyz',
        token: 'raw-jwt',
      },
      'request log',
    );

    const output = chunks.join('');
    expect(output).not.toContain('super-secret-jwt');
    expect(output).not.toContain('secret-cookie');
    expect(output).not.toContain('top-level-secret');
    expect(output).not.toContain('sb-token=xyz');
    expect(output).not.toContain('raw-jwt');
    expect(output).toContain('[REDACTED]');
  });
});
