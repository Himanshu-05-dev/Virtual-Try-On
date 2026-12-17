import type {
  AccessorySlotName,
  ClothingSlotName,
  ProductCategory,
  SlotName,
  Slots,
} from '@tryon/shared';

export const DEFAULT_MAX_CLOTHING_ITEMS = 3;

export const CLOTHING_SLOTS: readonly ClothingSlotName[] = ['bottom', 'top', 'dress', 'outer'];
export const ACCESSORY_SLOTS: readonly AccessorySlotName[] = ['feet', 'eyes', 'ears'];

export function isClothingSlot(slot: SlotName): slot is ClothingSlotName {
  return slot === 'top' || slot === 'bottom' || slot === 'dress' || slot === 'outer';
}

export function applyItem(slots: Slots, product: { id: string; category: ProductCategory }): Slots {
  const next: Slots = { ...slots };
  next[product.category] = product.id;

  if (product.category === 'dress') {
    delete next.top;
    delete next.bottom;
  } else if (product.category === 'top' || product.category === 'bottom') {
    delete next.dress;
  }

  return next;
}

export function removeItem(slots: Slots, slotName: SlotName): Slots {
  const next: Slots = { ...slots };
  delete next[slotName];
  return next;
}

export interface SlotValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateSlots(
  slots: Slots,
  maxClothingItems = DEFAULT_MAX_CLOTHING_ITEMS,
): SlotValidationResult {
  const errors: string[] = [];

  const hasDress = Boolean(slots.dress);
  const hasTop = Boolean(slots.top);
  const hasBottom = Boolean(slots.bottom);

  if (hasDress && (hasTop || hasBottom)) {
    errors.push('Dress cannot be combined with top or bottom in the same outfit');
  }

  let clothingCount = 0;
  for (const slot of CLOTHING_SLOTS) {
    if (slots[slot]) {
      clothingCount += 1;
    }
  }

  if (clothingCount > maxClothingItems) {
    errors.push(
      `Maximum of ${maxClothingItems} clothing items allowed per outfit (got ${clothingCount})`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
