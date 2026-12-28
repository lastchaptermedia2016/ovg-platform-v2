import { z } from 'zod';
import {
  CatalogError,
  type CatalogProduct,
  type CatalogProvider,
  type CatalogProviderResult,
  type CatalogVariant,
  type StockStatus,
} from './types';

// ────────────────────────────────────────────────────────────────────
// WooCommerce catalog provider (read-only)
// ────────────────────────────────────────────────────────────────────
// Reads a client's own store through the WooCommerce REST API v3 with the
// client's consumer key and secret, sent as HTTP Basic auth over HTTPS (the
// method WooCommerce recommends; query-string keys end up in logs). It only
// ever sends GET requests and never changes anything on the store.

export interface WooCommerceCredentials {
  storeUrl: string;
  consumerKey: string;
  consumerSecret: string;
}

export interface WooCommerceProviderOptions {
  fetchImpl?: typeof fetch;
  /** Per-request timeout. */
  timeoutMs?: number;
  /** Variations read for each variable product. */
  maxVariationsPerProduct?: number;
}

const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_MAX_VARIATIONS = 20;
const API_PREFIX = '/wp-json/wc/v3';

const WooStockStatusSchema = z.enum(['instock', 'outofstock', 'onbackorder']);

const WooProductSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    sku: z.string().nullable().optional(),
    price: z.string().nullable().optional(),
    status: z.string().optional(),
    catalog_visibility: z.string().optional(),
    type: z.string().optional(),
    stock_status: WooStockStatusSchema.optional(),
    stock_quantity: z.number().nullable().optional(),
    permalink: z.string().nullable().optional(),
    variations: z.array(z.number()).optional(),
    // Core since WooCommerce 9.6; absent on older stores.
    brands: z.array(z.object({ name: z.string() }).passthrough()).optional(),
  })
  .passthrough();

const WooVariationSchema = z
  .object({
    id: z.number(),
    sku: z.string().nullable().optional(),
    price: z.string().nullable().optional(),
    status: z.string().optional(),
    stock_status: WooStockStatusSchema.optional(),
    stock_quantity: z.number().nullable().optional(),
    attributes: z
      .array(z.object({ name: z.string().optional(), option: z.string().optional() }).passthrough())
      .optional(),
  })
  .passthrough();

const WooCurrencySchema = z.object({ code: z.string().min(3) }).passthrough();

type WooProduct = z.infer<typeof WooProductSchema>;
type WooVariation = z.infer<typeof WooVariationSchema>;

/**
 * Validate and normalise a store URL. Only HTTPS is accepted, because the
 * consumer key and secret travel in the Authorization header. A WordPress
 * install in a sub-folder keeps its path; a trailing slash is dropped.
 */
export function normalizeStoreUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new CatalogError('not_configured', 'The store URL is not a valid address.');
  }
  if (url.protocol !== 'https:') {
    throw new CatalogError('not_configured', 'The store URL must start with https://.');
  }
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
};

/** WooCommerce returns names with HTML entities (e.g. "&#8211;"). */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function mapStock(status: z.infer<typeof WooStockStatusSchema> | undefined): StockStatus {
  switch (status) {
    case 'outofstock':
      return 'out_of_stock';
    case 'onbackorder':
      return 'on_backorder';
    default:
      return 'in_stock';
  }
}

function emptyToNull(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function mapVariation(v: WooVariation): CatalogVariant {
  const label = (v.attributes ?? [])
    .map((a) => (a.option ? decodeHtmlEntities(a.option) : ''))
    .filter((s) => s !== '')
    .join(', ');
  return {
    id: String(v.id),
    label: label || `Option ${v.id}`,
    sku: emptyToNull(v.sku),
    price: emptyToNull(v.price),
    stockStatus: mapStock(v.stock_status),
    stockQuantity: v.stock_quantity ?? null,
  };
}

function mapBrands(p: WooProduct): string[] {
  return (p.brands ?? []).map((b) => decodeHtmlEntities(b.name).trim()).filter((name) => name !== '');
}

function isListed(p: WooProduct): boolean {
  return (p.status ?? 'publish') === 'publish' && p.catalog_visibility !== 'hidden';
}

export function createWooCommerceProvider(
  credentials: WooCommerceCredentials,
  options: WooCommerceProviderOptions = {}
): CatalogProvider {
  const baseUrl = normalizeStoreUrl(credentials.storeUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxVariations = options.maxVariationsPerProduct ?? DEFAULT_MAX_VARIATIONS;
  const authHeader = `Basic ${Buffer.from(
    `${credentials.consumerKey}:${credentials.consumerSecret}`
  ).toString('base64')}`;

  let currencyPromise: Promise<string | null> | null = null;

  async function get(path: string, params: Record<string, string>): Promise<unknown> {
    const url = new URL(`${baseUrl}${API_PREFIX}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(url.toString(), {
        method: 'GET',
        headers: { Authorization: authHeader, Accept: 'application/json' },
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch (err) {
      if (controller.signal.aborted) {
        throw new CatalogError('timeout', 'The store took too long to answer.');
      }
      throw new CatalogError(
        'unreachable',
        err instanceof Error ? `The store could not be reached: ${err.message}` : 'The store could not be reached.'
      );
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 401 || res.status === 403) {
      throw new CatalogError('auth', 'The store refused the API key.');
    }
    if (!res.ok) {
      throw new CatalogError('bad_response', `The store answered with HTTP ${res.status}.`);
    }
    try {
      return (await res.json()) as unknown;
    } catch {
      throw new CatalogError('bad_response', 'The store did not return valid JSON.');
    }
  }

  function storeCurrency(): Promise<string | null> {
    if (!currencyPromise) {
      currencyPromise = get('/data/currencies/current', {})
        .then((body) => {
          const parsed = WooCurrencySchema.safeParse(body);
          return parsed.success ? parsed.data.code.toUpperCase() : null;
        })
        .catch(() => null);
    }
    return currencyPromise;
  }

  async function variationsFor(productId: number): Promise<CatalogVariant[]> {
    const body = await get(`/products/${productId}/variations`, {
      per_page: String(maxVariations),
      status: 'publish',
    });
    const parsed = z.array(WooVariationSchema).safeParse(body);
    if (!parsed.success) {
      throw new CatalogError('bad_response', 'The store returned variations in an unexpected shape.');
    }
    return parsed.data
      .filter((v) => (v.status ?? 'publish') === 'publish')
      .map(mapVariation);
  }

  return {
    async searchProducts(query: string, limit: number): Promise<CatalogProviderResult> {
      const [body, currency] = await Promise.all([
        get('/products', {
          search: query,
          per_page: String(limit),
          status: 'publish',
        }),
        storeCurrency(),
      ]);
      const parsed = z.array(WooProductSchema).safeParse(body);
      if (!parsed.success) {
        throw new CatalogError('bad_response', 'The store returned products in an unexpected shape.');
      }
      const listed = parsed.data.filter(isListed);

      const products = await Promise.all(
        listed.map(async (p): Promise<CatalogProduct> => {
          const variants =
            p.type === 'variable' && (p.variations?.length ?? 0) > 0 ? await variationsFor(p.id) : [];
          return {
            id: String(p.id),
            name: decodeHtmlEntities(p.name),
            sku: emptyToNull(p.sku),
            price: emptyToNull(p.price),
            currency,
            stockStatus: mapStock(p.stock_status),
            stockQuantity: p.stock_quantity ?? null,
            permalink: emptyToNull(p.permalink),
            brands: mapBrands(p),
            variants,
          };
        })
      );
      return { products };
    },
  };
}
