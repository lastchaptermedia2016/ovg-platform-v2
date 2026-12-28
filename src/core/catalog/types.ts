// ────────────────────────────────────────────────────────────────────
// Catalog lookup: the shared stock-lookup shape
// ────────────────────────────────────────────────────────────────────
// This is the one result shape every channel reads (the console AI today,
// the phone receptionist next). When the orb build starts, agree on this
// shape with it before either side changes it, so both point at one
// contract instead of drifting apart.

/** Normalised stock state, independent of the store platform. */
export type StockStatus = 'in_stock' | 'out_of_stock' | 'on_backorder';

/** One purchasable option of a product, such as a size or a colour. */
export interface CatalogVariant {
  id: string;
  /** Human label built from the variant's attributes, e.g. "Red, Large". */
  label: string;
  sku: string | null;
  /** Decimal price as the store gives it, e.g. "1299.00". Null when unpriced. */
  price: string | null;
  stockStatus: StockStatus;
  /** Units on hand when the store tracks them; null when it does not. */
  stockQuantity: number | null;
}

export interface CatalogProduct {
  id: string;
  name: string;
  sku: string | null;
  /** Decimal price as the store gives it, e.g. "1299.00". Null when unpriced. */
  price: string | null;
  /** ISO 4217 code of the store's currency, e.g. "ZAR". Null if unknown. */
  currency: string | null;
  stockStatus: StockStatus;
  stockQuantity: number | null;
  permalink: string | null;
  /**
   * Brand names as the store lists them (WooCommerce 9.6+ Brands). Empty when
   * the store doesn't use brands. The phone agent feeds these to its
   * speech-to-text as key terms, so callers' brand names are heard right.
   */
  brands: string[];
  /** Purchasable options. Empty for a simple product. */
  variants: CatalogVariant[];
}

/**
 * Which case a lookup is. The phone agent reports the same three:
 * - in_stock: something matched and at least one match can be ordered now
 *   (in stock or on backorder)
 * - out_of_stock: something matched and every match is sold out
 * - no_match: nothing matched the words. Never an out-of-stock answer: by
 *   voice it usually means the name was misheard.
 */
export type CatalogLookupOutcome = 'in_stock' | 'out_of_stock' | 'no_match';

/** What a store returns for a search. */
export interface CatalogProviderResult {
  products: CatalogProduct[];
}

/** What every channel reads: the products plus which case it is. */
export interface CatalogSearchResult extends CatalogProviderResult {
  outcome: CatalogLookupOutcome;
}

/** Read-only product lookup against one store. */
export interface CatalogProvider {
  searchProducts(query: string, limit: number): Promise<CatalogProviderResult>;
}

export type CatalogErrorKind =
  | 'not_configured'
  | 'auth'
  | 'timeout'
  | 'unreachable'
  | 'bad_response';

/** A lookup failure. Callers must never turn one into a made-up answer. */
export class CatalogError extends Error {
  readonly kind: CatalogErrorKind;

  constructor(kind: CatalogErrorKind, message: string) {
    super(message);
    this.name = 'CatalogError';
    this.kind = kind;
  }
}
