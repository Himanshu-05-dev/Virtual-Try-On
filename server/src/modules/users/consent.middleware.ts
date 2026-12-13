import type { NextFunction, Request, Response } from 'express';
import { logger } from '../../lib/logger.js';
import { getProfile, hasValidConsent, type ProfileClient } from './users.service.js';

export interface RequireConsentOptions {
  createProfileClient: (accessToken: string) => ProfileClient;
  requiredPolicyVersion: string;
}

export function createRequireConsent(options: RequireConsentOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user || !req.accessToken) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      const profileClient = options.createProfileClient(req.accessToken);
      const profile = await getProfile(profileClient, req.user.id);

      if (!hasValidConsent(profile, options.requiredPolicyVersion)) {
        res.status(403).json({
          error: 'Consent required',
          code: 'CONSENT_REQUIRED',
          requiredPolicyVersion: options.requiredPolicyVersion,
        });
        return;
      }

      next();
    } catch (err) {
      logger.error(
        { userId: req.user.id, err: err instanceof Error ? err.message : 'unknown' },
        'Consent check failed',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  };
}
