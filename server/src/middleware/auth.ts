import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthUser } from '@tryon/shared';
import { logger } from '../lib/logger.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      accessToken?: string;
    }
  }
}

export type TokenVerifier = (token: string) => Promise<AuthUser | null>;

type ClaimsResult = Awaited<ReturnType<SupabaseClient['auth']['getClaims']>>;

export interface ClaimsAuthClient {
  getClaims(jwt?: string): Promise<ClaimsResult>;
}

export function createSupabaseTokenVerifier(authClient: ClaimsAuthClient): TokenVerifier {
  return async (token: string): Promise<AuthUser | null> => {
    const trimmed = token.trim();
    if (!trimmed || trimmed.startsWith('sb_publishable_') || trimmed.startsWith('sb_secret_')) {
      return null;
    }

    const { data, error } = await authClient.getClaims(trimmed);
    if (error || !data?.claims) {
      return null;
    }

    const claims = data.claims as Record<string, unknown>;
    const sub = claims.sub;
    const role = claims.role;
    const email = claims.email;

    if (typeof sub !== 'string' || sub.trim().length === 0) {
      return null;
    }

    // Require an authenticated user JWT; reject anon/service_role/other token roles.
    if (role !== 'authenticated') {
      return null;
    }

    return {
      id: sub,
      email: typeof email === 'string' && email.length > 0 ? email : null,
    };
  };
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match ? match[1] : null;
}

export function createRequireUser(verifyToken: TokenVerifier) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      const user = await verifyToken(token);
      if (!user) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      req.user = user;
      req.accessToken = token;
      next();
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : 'unknown' },
        'JWT verification failed',
      );
      res.status(401).json({ error: 'Unauthorized' });
    }
  };
}

export function createAuthRateLimiter() {
  return rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again shortly' },
  });
}
