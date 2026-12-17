import { MockTryOnProvider } from './mock.provider.js';
import { TryOnError, type TryOnProvider } from './tryon.types.js';

export type TryOnProviderName = 'mock' | 'huggingface' | 'replicate';

export interface ProviderFactoryOptions {
  providerName: TryOnProviderName;
  mockFailRate?: number;
  mockDelayMs?: number;
}

export function getProvider(options: ProviderFactoryOptions): TryOnProvider {
  switch (options.providerName) {
    case 'mock':
      return new MockTryOnProvider({
        failRate: options.mockFailRate,
        delayMs: options.mockDelayMs,
      });
    case 'huggingface':
    case 'replicate':
      throw new TryOnError(
        'PROVIDER_DOWN',
        false,
        `Try-on provider "${options.providerName}" is not implemented yet`,
      );
  }
}
