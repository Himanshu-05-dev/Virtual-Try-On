import { z } from 'zod';

export const outfitIdParamSchema = z.string().uuid();

export const slotParamSchema = z.enum(['top', 'bottom', 'dress', 'outer', 'feet', 'eyes', 'ears']);

export const createOutfitBodySchema = z.object({
  avatarId: z.string().uuid(),
});

export const setSlotBodySchema = z.object({
  productId: z.string().uuid(),
});
