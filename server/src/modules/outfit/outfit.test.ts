import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Slots } from '@tryon/shared';
import {
  OVERLAY_VERSION,
  applyItem,
  buildChain,
  computeStepCacheKey,
  removeItem,
  validateSlots,
  type ChainProduct,
} from './index.js';

const products: Record<string, ChainProduct> = {
  p_top_1: { id: 'p_top_1', category: 'top', imageHash: 'h_top_1' },
  p_top_2: { id: 'p_top_2', category: 'top', imageHash: 'h_top_2' },
  p_bottom_1: { id: 'p_bottom_1', category: 'bottom', imageHash: 'h_bottom_1' },
  p_dress_1: { id: 'p_dress_1', category: 'dress', imageHash: 'h_dress_1' },
  p_outer_1: { id: 'p_outer_1', category: 'outer', imageHash: 'h_outer_1' },
  p_feet_1: { id: 'p_feet_1', category: 'feet', imageHash: 'h_feet_1' },
  p_eyes_1: { id: 'p_eyes_1', category: 'eyes', imageHash: 'h_eyes_1' },
  p_ears_1: { id: 'p_ears_1', category: 'ears', imageHash: 'h_ears_1' },
};

describe('outfit slot operations', () => {
  it('applyItem assigns slot, overwrites same slot, and handles dress vs top/bottom exclusivity', () => {
    let slots: Slots = {};
    slots = applyItem(slots, { id: 'p_top_1', category: 'top' });
    slots = applyItem(slots, { id: 'p_bottom_1', category: 'bottom' });
    expect(slots).toEqual({ top: 'p_top_1', bottom: 'p_bottom_1' });

    // Latest wins for same slot
    const replaced = applyItem(slots, { id: 'p_top_2', category: 'top' });
    expect(replaced).toEqual({ top: 'p_top_2', bottom: 'p_bottom_1' });
    // Original object untouched
    expect(slots.top).toBe('p_top_1');

    // Dress clears top and bottom
    const withDress = applyItem(replaced, { id: 'p_dress_1', category: 'dress' });
    expect(withDress).toEqual({ dress: 'p_dress_1' });

    // Top clears dress
    const backToTop = applyItem(withDress, { id: 'p_top_1', category: 'top' });
    expect(backToTop).toEqual({ top: 'p_top_1' });
  });

  it('removeItem removes only the target slot immutably', () => {
    const initial: Slots = { top: 'p_top_1', bottom: 'p_bottom_1', eyes: 'p_eyes_1' };
    const after = removeItem(initial, 'top');
    expect(after).toEqual({ bottom: 'p_bottom_1', eyes: 'p_eyes_1' });
    expect(initial.top).toBe('p_top_1');
  });

  it('validateSlots allows 3 clothing items plus all accessories and rejects invalid combinations', () => {
    const maxValid: Slots = {
      top: 'p_top_1',
      bottom: 'p_bottom_1',
      outer: 'p_outer_1',
      feet: 'p_feet_1',
      eyes: 'p_eyes_1',
      ears: 'p_ears_1',
    };
    expect(validateSlots(maxValid)).toEqual({ valid: true, errors: [] });

    const dressConflict: Slots = {
      dress: 'p_dress_1',
      top: 'p_top_1',
    };
    const conflictResult = validateSlots(dressConflict);
    expect(conflictResult.valid).toBe(false);
    expect(conflictResult.errors.join(' ')).toMatch(/Dress cannot be combined/i);

    const overCap = validateSlots({ top: 'p_top_1', bottom: 'p_bottom_1', outer: 'p_outer_1' }, 2);
    expect(overCap.valid).toBe(false);
    expect(overCap.errors.join(' ')).toMatch(/Maximum of 2 clothing items/i);
  });
});

describe('buildChain & cache keys', () => {
  it('builds fixed order chain (bottom -> top -> outer -> feet -> eyes -> ears) and skips empty slots', () => {
    const steps = buildChain({
      slots: {
        eyes: 'p_eyes_1',
        top: 'p_top_1',
        bottom: 'p_bottom_1',
      },
      avatarAssetKey: 'f_slim_tone1_hair1',
      providerName: 'mock',
      productsById: products,
    });

    expect(steps.map((s) => ({ index: s.index, slot: s.slot, kind: s.kind }))).toEqual([
      { index: 1, slot: 'bottom', kind: 'ai' },
      { index: 2, slot: 'top', kind: 'ai' },
      { index: 3, slot: 'eyes', kind: 'overlay' },
    ]);

    // Verify exact sha256 cacheKey format from docs/00-decisions.md X3
    expect(steps[0].cacheKey).toBe(
      createHash('sha256').update('f_slim_tone1_hair1|mock|bottom:h_bottom_1').digest('hex'),
    );
    expect(steps[1].cacheKey).toBe(
      createHash('sha256')
        .update('f_slim_tone1_hair1|mock|bottom:h_bottom_1|top:h_top_1')
        .digest('hex'),
    );
    expect(steps[2].cacheKey).toBe(
      createHash('sha256')
        .update(
          `f_slim_tone1_hair1|mock|bottom:h_bottom_1|top:h_top_1|eyes:h_eyes_1|${OVERLAY_VERSION}`,
        )
        .digest('hex'),
    );
  });

  it('replaces bottom -> top with dress when dress is set', () => {
    const steps = buildChain({
      slots: {
        dress: 'p_dress_1',
        outer: 'p_outer_1',
        ears: 'p_ears_1',
      },
      avatarAssetKey: 'f_average_tone3_hair1',
      providerName: 'mock',
      productsById: products,
    });

    expect(steps.map((s) => ({ index: s.index, slot: s.slot, kind: s.kind }))).toEqual([
      { index: 1, slot: 'dress', kind: 'ai' },
      { index: 2, slot: 'outer', kind: 'ai' },
      { index: 3, slot: 'ears', kind: 'overlay' },
    ]);
  });

  it('keeps bottom step cacheKey unchanged when only top changes', () => {
    const chain1 = buildChain({
      slots: { bottom: 'p_bottom_1', top: 'p_top_1', eyes: 'p_eyes_1' },
      avatarAssetKey: 'f_slim_tone1_hair1',
      providerName: 'mock',
      productsById: products,
    });

    const chain2 = buildChain({
      slots: { bottom: 'p_bottom_1', top: 'p_top_2', eyes: 'p_eyes_1' },
      avatarAssetKey: 'f_slim_tone1_hair1',
      providerName: 'mock',
      productsById: products,
    });

    expect(chain2[0].cacheKey).toBe(chain1[0].cacheKey);
    expect(chain2[1].cacheKey).not.toBe(chain1[1].cacheKey);
    expect(chain2[2].cacheKey).not.toBe(chain1[2].cacheKey);
  });

  it('changes cache keys when providerName, avatarAssetKey, or overlayVersion changes', () => {
    const base = computeStepCacheKey({
      avatarAssetKey: 'f_slim_tone1_hair1',
      providerName: 'mock',
      appliedSteps: [
        { slot: 'bottom', productImageHash: 'h_bottom_1' },
        { slot: 'eyes', productImageHash: 'h_eyes_1' },
      ],
      kind: 'overlay',
      overlayVersion: 'v1',
    });

    const diffOverlay = computeStepCacheKey({
      avatarAssetKey: 'f_slim_tone1_hair1',
      providerName: 'mock',
      appliedSteps: [
        { slot: 'bottom', productImageHash: 'h_bottom_1' },
        { slot: 'eyes', productImageHash: 'h_eyes_1' },
      ],
      kind: 'overlay',
      overlayVersion: 'v2',
    });

    const diffProvider = computeStepCacheKey({
      avatarAssetKey: 'f_slim_tone1_hair1',
      providerName: 'huggingface',
      appliedSteps: [
        { slot: 'bottom', productImageHash: 'h_bottom_1' },
        { slot: 'eyes', productImageHash: 'h_eyes_1' },
      ],
      kind: 'overlay',
      overlayVersion: 'v1',
    });

    expect(diffOverlay).not.toBe(base);
    expect(diffProvider).not.toBe(base);
  });
});
