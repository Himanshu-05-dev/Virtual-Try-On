export {
  ACCESSORY_SLOTS,
  CLOTHING_SLOTS,
  DEFAULT_MAX_CLOTHING_ITEMS,
  applyItem,
  isClothingSlot,
  removeItem,
  validateSlots,
  type SlotValidationResult,
} from './slots.js';
export {
  OVERLAY_VERSION,
  buildChain,
  computeStepCacheKey,
  type AppliedStepHash,
  type BuildChainInput,
  type CacheKeyInput,
  type ChainProduct,
} from './chain.js';
export {
  OutfitHttpError,
  createOutfit,
  createSupabaseOutfitClient,
  getOutfit,
  listOutfits,
  removeOutfitSlot,
  requestOutfitRender,
  setOutfitSlot,
  type OutfitClient,
  type OutfitQueryResult,
  type RequestOutfitRenderParams,
} from './outfit.service.js';
export { createOutfitRouter, type OutfitRouterOptions } from './outfit.routes.js';
