import { decryptSecret, isEncryptedSecret } from '@/lib/security/integration-secrets';
import { hasLiveInventoryCredentials } from './readiness';
import { lookupOutcome } from './outcome';
import { CatalogError, type CatalogProvider, type CatalogSearchResult } from './types';
import {
  createWooCommerceProvider,
  normalizeStoreUrl,
  type WooCommerceCredentials,
  type WooCommerceProviderOptions,
} from './woocommerce-provider';

// ────────────────────────────────────────────────────────────────────
// Catalog service: one tenant's store lookup, with a short cache
// ────────────────────────────────────────────────────────────────────
// Every channel (console AI, phone receptionist) goes through here, so the
// credentials, the cache and the error handling are the same everywhere.
// The cache key always starts with the tenant id, so one tenant can never be
// served another tenant's results, even for the same store and query.

export const CATALOG_CACHE_TTL_MS = 60_000;
const CATALOG_CACHE_MAX_ENTRIES = 500;
export const CATALOG_DEFAULT_LIMIT = 5;
export const CATALOG_MAX_LIMIT = 10;
export const CATALOG_MAX_QUERY_LENGTH = 120;

interface CacheEntry {
  expiresAt: number;
  value: CatalogSearchResult;
}

const cache = new Map<string, CacheEntry>();

/** Test hook: empty the in-process cache. */
export function clearCatalogCache(): void {
  cache.clear();
}

function readSecret(value: unknown): string | null {
  return isEncryptedSecret(value) ? decryptSecret(value) : null;
}

/**
 * Turn a tenant's saved live-inventory config into usable credentials, or
 * null when anything is missing or a secret cannot be decrypted.
 */
export function resolveCatalogCredentials(
  config: Record<string, unknown> | null | undefined
): WooCommerceCredentials | null {
  if (!config || !hasLiveInventoryCredentials(config)) return null;
  const consumerKey = readSecret(config.wooConsumerKey);
  const consumerSecret = readSecret(config.wooConsumerSecret);
  if (!consumerKey || !consumerSecret || typeof config.storeUrl !== 'string') return null;
  return { storeUrl: config.storeUrl, consumerKey, consumerSecret };
}

export interface CatalogSearchInput {
  tenantId: string;
  config: Record<string, unknown> | null | undefined;
  query: string;
  limit?: number;
}

export interface CatalogServiceDeps {
  providerOptions?: WooCommerceProviderOptions;
  createProvider?: (credentials: WooCommerceCredentials, options?: WooCommerceProviderOptions) => CatalogProvider;
  now?: () => number;
}

function normalizeQuery(query: string): string {
  return query.replace(/\s+/g, ' ').trim().slice(0, CATALOG_MAX_QUERY_LENGTH);
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return CATALOG_DEFAULT_LIMIT;
  return Math.min(CATALOG_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

function remember(key: string, value: CatalogSearchResult, now: number): void {
  if (cache.size >= CATALOG_CACHE_MAX_ENTRIES) {
    for (const [k, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(k);
    }
    if (cache.size >= CATALOG_CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  cache.set(key, { expiresAt: now + CATALOG_CACHE_TTL_MS, value });
}

/**
 * Search a tenant's store. Throws CatalogError when the store is not set up
 * or cannot answer; never returns invented results.
 */
export async function searchTenantCatalog(
  input: CatalogSearchInput,
  deps: CatalogServiceDeps = {}
): Promise<CatalogSearchResult> {
  const query = normalizeQuery(input.query);
  if (!input.tenantId) {
    throw new CatalogError('not_configured', 'No tenant was given for the catalog lookup.');
  }
  if (query === '') {
    throw new CatalogError('bad_response', 'The product search was empty.');
  }
  const credentials = resolveCatalogCredentials(input.config);
  if (!credentials) {
    throw new CatalogError('not_configured', 'The store connection is not set up.');
  }

  const limit = clampLimit(input.limit);
  const now = (deps.now ?? Date.now)();
  const key = [input.tenantId, normalizeStoreUrl(credentials.storeUrl), query.toLowerCase(), limit].join('|');
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.value;

  const create = deps.createProvider ?? createWooCommerceProvider;
  const provider = create(credentials, deps.providerOptions);
  const { products } = await provider.searchProducts(query, limit);
  const result: CatalogSearchResult = { outcome: lookupOutcome(products), products };
  remember(key, result, now);
  return result;
}
