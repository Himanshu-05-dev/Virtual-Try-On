export {
  PRODUCTS_BUCKET,
  createSupabaseProductClient,
  getOwnedProduct,
  getOwnedProductsMap,
  listUserProducts,
  type ProductClient,
  type ProductQueryResult,
  type ProductRow,
} from './products.service.js';
export { createProductsRouter, type ProductsRouterOptions } from './products.routes.js';
