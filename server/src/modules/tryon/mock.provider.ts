import sharp, { type Metadata } from 'sharp';
import {
  TryOnError,
  type TryOnInput,
  type TryOnOutput,
  type TryOnProvider,
} from './tryon.types.js';

export interface MockTryOnProviderOptions {
  failRate?: number;
  delayMs?: number;
  randomFn?: () => number;
}

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (ch) => {
    switch (ch) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      case '"':
        return '&quot;';
      default:
        return ch;
    }
  });
}

export class MockTryOnProvider implements TryOnProvider {
  readonly name = 'mock';
  private readonly failRate: number;
  private readonly delayMs: number;
  private readonly randomFn: () => number;

  constructor(options: MockTryOnProviderOptions = {}) {
    this.failRate = options.failRate ?? 0;
    this.delayMs = options.delayMs ?? 1500;
    this.randomFn = options.randomFn ?? Math.random;
  }

  async tryOn(input: TryOnInput): Promise<TryOnOutput> {
    const startedAt = Date.now();

    if (input.personImage.byteLength === 0 || input.garmentImage.byteLength === 0) {
      throw new TryOnError(
        'BAD_INPUT',
        false,
        'Person and garment image buffers must be non-empty',
      );
    }

    let personMeta: Metadata;
    try {
      personMeta = await sharp(input.personImage).metadata();
      await sharp(input.garmentImage).metadata();
    } catch (err) {
      throw new TryOnError('BAD_INPUT', false, 'Invalid person or garment image buffer', {
        cause: err,
      });
    }

    const width = personMeta.width ?? 768;
    const height = personMeta.height ?? 1024;
    if (width <= 0 || height <= 0) {
      throw new TryOnError('BAD_INPUT', false, 'Invalid person image dimensions');
    }

    if (this.delayMs > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, this.delayMs);
      });
    }

    if (this.failRate > 0 && this.randomFn() < this.failRate) {
      throw new TryOnError('PROVIDER_DOWN', true, 'Simulated mock try-on provider failure');
    }

    const bannerWidth = Math.max(160, Math.min(width, Math.round(width * 0.6)));
    const bannerHeight = Math.max(44, Math.round(height * 0.06));
    const fontSize = Math.max(16, Math.round(bannerHeight * 0.45));
    const label = escapeXml(`MOCK (${input.category})`);

    const overlaySvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${bannerWidth}" height="${bannerHeight}">
        <rect x="0" y="0" width="${bannerWidth}" height="${bannerHeight}" rx="10" fill="rgba(15,23,42,0.85)" stroke="#f59e0b" stroke-width="3"/>
        <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="${fontSize}" font-weight="bold" fill="#fbbf24">${label}</text>
      </svg>`,
    );

    const imageBuffer = await sharp(input.personImage)
      .composite([
        {
          input: overlaySvg,
          gravity: 'north',
          top: 16,
          left: Math.round((width - bannerWidth) / 2),
        },
      ])
      .webp({ quality: 85 })
      .toBuffer();

    return {
      imageBuffer,
      mimeType: 'image/webp',
      durationMs: Math.max(0, Date.now() - startedAt),
      costUsd: 0,
      providerMeta: {
        mock: true,
        category: input.category,
        personMimeType: input.personMimeType,
        garmentMimeType: input.garmentMimeType,
      },
    };
  }
}
