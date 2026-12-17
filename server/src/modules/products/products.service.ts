import type { SupabaseClient } from '@supabase/supabase-js';
import type { ProductCategory, ProductSummary } from '@tryon/shared';
import { createUserScopedSignedUrl } from '../../lib/supabase.js';

export const PRODUCTS_BUCKET = 'products';
const PRODUCT_URL_EXPIRES_SECONDS = 3600;

export interface ProductRow {
  id: string;
  user_id: string;
  source_url: string;
  title: string | null;
  category: ProductCategory;
  image_path: string;
  image_hash: string;
  created_at: string;
}

export interface ProductQueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}

export interface ProductClient {
  listByUserId(userId: string): Promise<ProductQueryResult<ProductRow[]>>;
  getById(userId: string, id: string): Promise<ProductQueryResult<ProductRow>>;
  getByIds(userId: string, ids: string[]): Promise<ProductQueryResult<ProductRow[]>>;
  createProductSignedUrl(
    userId: string,
    imagePath: string,
    expiresInSeconds: number,
  ): Promise<string | null>;
}

const PRODUCT_COLUMNS =
  'id, user_id, source_url, title, category, image_path, image_hash, created_at';

export function createSupabaseProductClient(supabase: SupabaseClient): ProductClient {
  return {
    async listByUserId(userId: string): Promise<ProductQueryResult<ProductRow[]>> {
      const { data, error } = await supabase
        .from('products')
        .select(PRODUCT_COLUMNS)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .returns<ProductRow[]>();

      return {
        data: data ?? [],
        error: error ? { message: error.message } : null,
      };
    },

    async getById(userId: string, id: string): Promise<ProductQueryResult<ProductRow>> {
      const { data, error } = await supabase
        .from('products')
        .select(PRODUCT_COLUMNS)
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle<ProductRow>();

      return {
        data: data ?? null,
        error: error ? { message: error.message } : null,
      };
    },

    async getByIds(userId: string, ids: string[]): Promise<ProductQueryResult<ProductRow[]>> {
      if (ids.length === 0) {
        return { data: [], error: null };
      }

      const { data, error } = await supabase
        .from('products')
        .select(PRODUCT_COLUMNS)
        .eq('user_id', userId)
        .in('id', ids)
        .returns<ProductRow[]>();

      return {
        data: data ?? [],
        error: error ? { message: error.message } : null,
      };
    },

    async createProductSignedUrl(
      userId: string,
      imagePath: string,
      expiresInSeconds: number,
    ): Promise<string | null> {
      return createUserScopedSignedUrl(
        supabase,
        PRODUCTS_BUCKET,
        userId,
        imagePath,
        expiresInSeconds,
      );
    },
  };
}

export async function listUserProducts(
  client: ProductClient,
  userId: string,
): Promise<ProductSummary[]> {
  const { data, error } = await client.listByUserId(userId);
  if (error || !data) {
    throw new Error(`Failed to list products: ${error?.message ?? 'unknown'}`);
  }

  return Promise.all(
    data.map(async (row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      source_url: row.source_url,
      image_path: row.image_path,
      image_hash: row.image_hash,
      imageUrl: await client.createProductSignedUrl(
        userId,
        row.image_path,
        PRODUCT_URL_EXPIRES_SECONDS,
      ),
      created_at: row.created_at,
    })),
  );
}

export async function getOwnedProduct(
  client: ProductClient,
  userId: string,
  productId: string,
): Promise<ProductRow | null> {
  const { data, error } = await client.getById(userId, productId);
  if (error) {
    throw new Error(`Failed to fetch product: ${error.message}`);
  }
  return data;
}

export async function getOwnedProductsMap(
  client: ProductClient,
  userId: string,
  productIds: string[],
): Promise<Map<string, ProductRow>> {
  const uniqueIds = Array.from(new Set(productIds));
  const { data, error } = await client.getByIds(userId, uniqueIds);
  if (error || !data) {
    throw new Error(`Failed to fetch products: ${error?.message ?? 'unknown'}`);
  }

  const map = new Map<string, ProductRow>();
  for (const row of data) {
    map.set(row.id, row);
  }
  return map;
}
