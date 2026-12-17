import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { logger } from '../../lib/logger.js';
import { listUserProducts, type ProductClient } from './products.service.js';

export interface ProductsRouterOptions {
  createProductClient: (accessToken: string) => ProductClient;
  enableRateLimit?: boolean;
}

export function createProductsRouter(options: ProductsRouterOptions): Router {
  const router = Router();

  if (options.enableRateLimit !== false) {
    router.use(
      rateLimit({
        windowMs: 60 * 1000,
        limit: 120,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: 'Too many requests, please try again shortly' },
      }),
    );
  }

  router.get('/', async (req: Request, res: Response) => {
    if (!req.user || !req.accessToken) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      const client = options.createProductClient(req.accessToken);
      const products = await listUserProducts(client, req.user.id);
      res.status(200).json({ products });
    } catch (err) {
      logger.error(
        { userId: req.user.id, err: err instanceof Error ? err.message : 'unknown' },
        'Failed to list products',
      );
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}
