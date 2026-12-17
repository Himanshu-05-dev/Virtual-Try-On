import { describe, expect, it } from 'vitest';
import { assertUserStoragePath } from './supabase.js';

describe('assertUserStoragePath', () => {
  it('accepts paths scoped under {userId}/', () => {
    expect(assertUserStoragePath('user-123', 'user-123/item.png')).toBe('user-123/item.png');
  });

  it('rejects paths belonging to another user or lacking user prefix', () => {
    expect(() => assertUserStoragePath('user-123', 'user-456/item.png')).toThrow(
      /must be scoped under user-123\//,
    );
    expect(() => assertUserStoragePath('user-123', 'item.png')).toThrow(
      /must be scoped under user-123\//,
    );
    expect(() => assertUserStoragePath('user-123', 'user-123/')).toThrow(
      /must be scoped under user-123\//,
    );
    expect(() => assertUserStoragePath('user-123', 'user-123/../user-456/item.png')).toThrow(
      /path traversal/,
    );
  });
});
