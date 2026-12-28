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
  /** Purchasable options. Empty for a simple product. */
  variants: CatalogVariant[];
}

export interface CatalogSearchResult {
  products: CatalogProduct[];
}

/** Read-only product lookup against one store. */
export interface CatalogProvider {
  searchProducts(query: string, limit: number): Promise<CatalogSearchResult>;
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
