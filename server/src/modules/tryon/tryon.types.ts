import type { ClothingSlotName, TryOnCategory } from '@tryon/shared';

export type { TryOnCategory };

export interface TryOnInput {
  personImage: Buffer;
  personMimeType: string;
  garmentImage: Buffer;
  garmentMimeType: string;
  category: TryOnCategory;
  garmentDescription?: string;
  seed?: number;
}

export interface TryOnOutput {
  imageBuffer: Buffer;
  mimeType: string;
  durationMs: number;
  costUsd?: number;
  providerMeta?: Record<string, unknown>;
}

export interface TryOnProvider {
  readonly name: string;
  tryOn(input: TryOnInput): Promise<TryOnOutput>;
}

export type TryOnErrorCode = 'TIMEOUT' | 'RATE_LIMITED' | 'BAD_INPUT' | 'PROVIDER_DOWN' | 'UNKNOWN';

export class TryOnError extends Error {
  readonly code: TryOnErrorCode;
  readonly retryable: boolean;

  constructor(code: TryOnErrorCode, retryable: boolean, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'TryOnError';
    this.code = code;
    this.retryable = retryable;
  }
}

export function slotToTryOnCategory(slot: ClothingSlotName): TryOnCategory {
  switch (slot) {
    case 'top':
    case 'outer':
      return 'upper_body';
    case 'bottom':
      return 'lower_body';
    case 'dress':
      return 'dress';
  }
}
