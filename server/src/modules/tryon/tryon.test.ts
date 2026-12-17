import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MockTryOnProvider, TryOnError, getProvider, slotToTryOnCategory } from './index.js';

async function createSamplePng(
  width = 240,
  height = 320,
  r = 180,
  g = 180,
  b = 180,
): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r, g, b, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

describe('tryon factory & slot mapping', () => {
  it('returns MockTryOnProvider for "mock" and rejects unimplemented providers', () => {
    const provider = getProvider({ providerName: 'mock', mockDelayMs: 0 });
    expect(provider.name).toBe('mock');
    expect(provider).toBeInstanceOf(MockTryOnProvider);

    expect(() => getProvider({ providerName: 'huggingface' })).toThrowError(TryOnError);
    expect(() => getProvider({ providerName: 'replicate' })).toThrowError(TryOnError);
  });

  it('maps clothing slots to TryOnCategory', () => {
    expect(slotToTryOnCategory('top')).toBe('upper_body');
    expect(slotToTryOnCategory('outer')).toBe('upper_body');
    expect(slotToTryOnCategory('bottom')).toBe('lower_body');
    expect(slotToTryOnCategory('dress')).toBe('dress');
  });
});

describe('MockTryOnProvider', () => {
  it('draws a visible MOCK overlay onto the person image buffer and preserves dimensions', async () => {
    const personImage = await createSamplePng(240, 320, 220, 220, 220);
    const garmentImage = await createSamplePng(200, 200, 40, 80, 160);

    const provider = new MockTryOnProvider({ delayMs: 0, failRate: 0 });
    const result = await provider.tryOn({
      personImage,
      personMimeType: 'image/png',
      garmentImage,
      garmentMimeType: 'image/png',
      category: 'upper_body',
    });

    expect(result.mimeType).toBe('image/png');
    expect(result.costUsd).toBe(0);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(Buffer.compare(result.imageBuffer, personImage)).not.toBe(0);

    const meta = await sharp(result.imageBuffer).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBe(240);
    expect(meta.height).toBe(320);
  });

  it('throws retryable PROVIDER_DOWN TryOnError when failRate triggers', async () => {
    const personImage = await createSamplePng();
    const garmentImage = await createSamplePng();

    const provider = new MockTryOnProvider({
      delayMs: 0,
      failRate: 1,
      randomFn: () => 0.1,
    });

    await expect(
      provider.tryOn({
        personImage,
        personMimeType: 'image/png',
        garmentImage,
        garmentMimeType: 'image/png',
        category: 'lower_body',
      }),
    ).rejects.toMatchObject({
      name: 'TryOnError',
      code: 'PROVIDER_DOWN',
      retryable: true,
    });
  });

  it('throws non-retryable BAD_INPUT TryOnError on empty or invalid buffers', async () => {
    const garmentImage = await createSamplePng();
    const provider = new MockTryOnProvider({ delayMs: 0 });

    await expect(
      provider.tryOn({
        personImage: Buffer.alloc(0),
        personMimeType: 'image/png',
        garmentImage,
        garmentMimeType: 'image/png',
        category: 'dress',
      }),
    ).rejects.toMatchObject({
      name: 'TryOnError',
      code: 'BAD_INPUT',
      retryable: false,
    });

    await expect(
      provider.tryOn({
        personImage: Buffer.from('not-an-image'),
        personMimeType: 'image/png',
        garmentImage,
        garmentMimeType: 'image/png',
        category: 'dress',
      }),
    ).rejects.toMatchObject({
      name: 'TryOnError',
      code: 'BAD_INPUT',
      retryable: false,
    });
  });
});
