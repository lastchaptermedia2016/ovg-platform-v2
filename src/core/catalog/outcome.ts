import type { CatalogLookupOutcome, CatalogProduct } from './types';

// ────────────────────────────────────────────────────────────────────
// Lookup outcome: found in stock, found out of stock, or no match
// ────────────────────────────────────────────────────────────────────
// Kept apart from the store provider so every provider reports the same
// three cases, and from the formatter so screens and voice agree.

/** Can be ordered now: in stock or on backorder. Variants decide when present. */
export function isOrderable(product: CatalogProduct): boolean {
  const statuses = product.variants.length > 0 ? product.variants.map((v) => v.stockStatus) : [product.stockStatus];
  return statuses.some((s) => s !== 'out_of_stock');
}

export function lookupOutcome(products: CatalogProduct[]): CatalogLookupOutcome {
  if (products.length === 0) return 'no_match';
  return products.some(isOrderable) ? 'in_stock' : 'out_of_stock';
}
