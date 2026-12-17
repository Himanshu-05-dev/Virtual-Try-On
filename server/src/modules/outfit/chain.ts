import { createHash } from 'node:crypto';
import type { OutfitStep, OutfitStepKind, ProductCategory, SlotName, Slots } from '@tryon/shared';
import { DEFAULT_MAX_CLOTHING_ITEMS, isClothingSlot, validateSlots } from './slots.js';

export const OVERLAY_VERSION = 'v1';

const CHAIN_ORDER_STANDARD: readonly SlotName[] = [
  'bottom',
  'top',
  'outer',
  'feet',
  'eyes',
  'ears',
];
const CHAIN_ORDER_DRESS: readonly SlotName[] = ['dress', 'outer', 'feet', 'eyes', 'ears'];

export interface ChainProduct {
  id: string;
  category: ProductCategory;
  imageHash: string;
}

export interface AppliedStepHash {
  slot: SlotName;
  productImageHash: string;
}

export interface CacheKeyInput {
  avatarAssetKey: string;
  providerName: string;
  appliedSteps: ReadonlyArray<AppliedStepHash>;
  kind: OutfitStepKind;
  overlayVersion?: string;
}

export function computeStepCacheKey(input: CacheKeyInput): string {
  const parts = [
    input.avatarAssetKey,
    input.providerName,
    ...input.appliedSteps.map((s) => `${s.slot}:${s.productImageHash}`),
  ];

  if (input.kind === 'overlay') {
    parts.push(input.overlayVersion ?? OVERLAY_VERSION);
  }

  return createHash('sha256').update(parts.join('|')).digest('hex');
}

export interface BuildChainInput {
  slots: Slots;
  avatarAssetKey: string;
  providerName: string;
  productsById: ReadonlyMap<string, ChainProduct> | Readonly<Record<string, ChainProduct>>;
  overlayVersion?: string;
  maxClothingItems?: number;
}

function lookupProduct(
  productsById: BuildChainInput['productsById'],
  productId: string,
): ChainProduct | undefined {
  if (productsById instanceof Map) {
    return productsById.get(productId);
  }
  return (productsById as Readonly<Record<string, ChainProduct>>)[productId];
}

export function buildChain(input: BuildChainInput): OutfitStep[] {
  const validation = validateSlots(
    input.slots,
    input.maxClothingItems ?? DEFAULT_MAX_CLOTHING_ITEMS,
  );
  if (!validation.valid) {
    throw new Error(`Invalid outfit slots: ${validation.errors.join('; ')}`);
  }

  const order = input.slots.dress ? CHAIN_ORDER_DRESS : CHAIN_ORDER_STANDARD;
  const appliedSteps: AppliedStepHash[] = [];
  const steps: OutfitStep[] = [];

  for (const slot of order) {
    const productId = input.slots[slot];
    if (!productId) {
      continue;
    }

    const product = lookupProduct(input.productsById, productId);
    if (!product) {
      throw new Error(`Missing product "${productId}" for slot "${slot}"`);
    }
    if (product.category !== slot) {
      throw new Error(
        `Product "${productId}" has category "${product.category}" which does not match slot "${slot}"`,
      );
    }

    appliedSteps.push({ slot, productImageHash: product.imageHash });
    const kind: OutfitStepKind = isClothingSlot(slot) ? 'ai' : 'overlay';

    steps.push({
      index: steps.length + 1,
      slot,
      kind,
      productId: product.id,
      cacheKey: computeStepCacheKey({
        avatarAssetKey: input.avatarAssetKey,
        providerName: input.providerName,
        appliedSteps,
        kind,
        overlayVersion: input.overlayVersion,
      }),
    });
  }

  return steps;
}
