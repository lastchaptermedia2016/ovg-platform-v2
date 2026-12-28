import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret } from '@/lib/security/integration-secrets';
import {
  CATALOG_CACHE_TTL_MS,
  clearCatalogCache,
  resolveCatalogCredentials,
  searchTenantCatalog,
} from './catalog-service';
import type { CatalogProvider, CatalogProviderResult } from './types';
import type { WooCommerceCredentials } from './woocommerce-provider';

function liveInventory(storeUrl: string, key: string, secret: string): Record<string, unknown> {
  return {
    enabled: true,
    inventoryProvider: 'WooCommerce',
    storeUrl,
    wooConsumerKey: encryptSecret(key),
    wooConsumerSecret: encryptSecret(secret),
  };
}

const RESULT: CatalogProviderResult = {
  products: [
    {
      id: '1',
      name: 'Drill',
      sku: null,
      price: '100.00',
      currency: 'ZAR',
      stockStatus: 'in_stock',
      stockQuantity: 3,
      permalink: null,
      brands: [],
      variants: [],
    },
  ],
};

function recordingProvider(result: CatalogProviderResult = RESULT) {
  const created: WooCommerceCredentials[] = [];
  const searches: Array<{ query: string; limit: number }> = [];
  const createProvider = (credentials: WooCommerceCredentials): CatalogProvider => {
    created.push(credentials);
    return {
      async searchProducts(query, limit) {
        searches.push({ query, limit });
        return result;
      },
    };
  };
  return { createProvider, created, searches };
}

beforeEach(() => clearCatalogCache());

describe('resolveCatalogCredentials', () => {
  it('decrypts a complete config', () => {
    expect(resolveCatalogCredentials(liveInventory('https://a.example', 'ck_a', 'cs_a'))).toEqual({
      storeUrl: 'https://a.example',
      consumerKey: 'ck_a',
      consumerSecret: 'cs_a',
    });
  });

  it('returns null when anything is missing, plain-text, or not https', () => {
    expect(resolveCatalogCredentials(undefined)).toBeNull();
    expect(resolveCatalogCredentials({ ...liveInventory('https://a.example', 'k', 's'), wooConsumerSecret: null })).toBeNull();
    expect(resolveCatalogCredentials({ ...liveInventory('https://a.example', 'k', 's'), wooConsumerKey: 'ck_plain' })).toBeNull();
    expect(resolveCatalogCredentials(liveInventory('http://a.example', 'k', 's'))).toBeNull();
    expect(resolveCatalogCredentials({ ...liveInventory('https://a.example', 'k', 's'), inventoryProvider: 'Shopify' })).toBeNull();
  });
});

describe('searchTenantCatalog', () => {
  it('uses only the credentials of the config it is given', async () => {
    const { createProvider, created } = recordingProvider();
    await searchTenantCatalog(
      { tenantId: 't-a', config: liveInventory('https://a.example', 'ck_a', 'cs_a'), query: 'drill' },
      { createProvider }
    );
    await searchTenantCatalog(
      { tenantId: 't-b', config: liveInventory('https://b.example', 'ck_b', 'cs_b'), query: 'drill' },
      { createProvider }
    );
    expect(created.map((c) => c.consumerKey)).toEqual(['ck_a', 'ck_b']);
  });

  it('caches per tenant: the same store and query for another tenant is never served from cache', async () => {
    const { createProvider, searches } = recordingProvider();
    const config = liveInventory('https://shared.example', 'ck', 'cs');
    await searchTenantCatalog({ tenantId: 't-a', config, query: 'Drill' }, { createProvider });
    await searchTenantCatalog({ tenantId: 't-a', config, query: '  drill ' }, { createProvider });
    expect(searches).toHaveLength(1);
    await searchTenantCatalog({ tenantId: 't-b', config, query: 'drill' }, { createProvider });
    expect(searches).toHaveLength(2);
  });

  it('expires the cache after the TTL', async () => {
    const { createProvider, searches } = recordingProvider();
    const config = liveInventory('https://a.example', 'ck', 'cs');
    const now = vi.fn(() => 1_000);
    await searchTenantCatalog({ tenantId: 't-a', config, query: 'drill' }, { createProvider, now });
    now.mockReturnValue(1_000 + CATALOG_CACHE_TTL_MS - 1);
    await searchTenantCatalog({ tenantId: 't-a', config, query: 'drill' }, { createProvider, now });
    expect(searches).toHaveLength(1);
    now.mockReturnValue(1_000 + CATALOG_CACHE_TTL_MS + 1);
    await searchTenantCatalog({ tenantId: 't-a', config, query: 'drill' }, { createProvider, now });
    expect(searches).toHaveLength(2);
  });

  it('clamps the limit and trims long queries', async () => {
    const { createProvider, searches } = recordingProvider();
    const config = liveInventory('https://a.example', 'ck', 'cs');
    await searchTenantCatalog({ tenantId: 't-a', config, query: 'x'.repeat(500), limit: 99 }, { createProvider });
    expect(searches[0].limit).toBe(10);
    expect(searches[0].query).toHaveLength(120);
  });

  it('says which case the lookup is: in stock, out of stock or no match', async () => {
    const config = liveInventory('https://a.example', 'ck', 'cs');
    const found = await searchTenantCatalog(
      { tenantId: 't-a', config, query: 'drill' },
      { createProvider: recordingProvider().createProvider }
    );
    expect(found.outcome).toBe('in_stock');
    expect(found.products).toEqual(RESULT.products);

    clearCatalogCache();
    const soldOut = await searchTenantCatalog(
      { tenantId: 't-a', config, query: 'drill' },
      {
        createProvider: recordingProvider({
          products: RESULT.products.map((p) => ({ ...p, stockStatus: 'out_of_stock' as const, stockQuantity: 0 })),
        }).createProvider,
      }
    );
    expect(soldOut.outcome).toBe('out_of_stock');

    clearCatalogCache();
    const none = await searchTenantCatalog(
      { tenantId: 't-a', config, query: 'posh coatless throw' },
      { createProvider: recordingProvider({ products: [] }).createProvider }
    );
    expect(none).toEqual({ outcome: 'no_match', products: [] });
  });

  it('refuses to look anything up without a tenant, a query or a connection', async () => {
    const { createProvider, searches } = recordingProvider();
    const config = liveInventory('https://a.example', 'ck', 'cs');
    await expect(searchTenantCatalog({ tenantId: '', config, query: 'drill' }, { createProvider })).rejects.toMatchObject({ kind: 'not_configured' });
    await expect(searchTenantCatalog({ tenantId: 't', config, query: '   ' }, { createProvider })).rejects.toMatchObject({ kind: 'bad_response' });
    await expect(searchTenantCatalog({ tenantId: 't', config: {}, query: 'drill' }, { createProvider })).rejects.toMatchObject({ kind: 'not_configured' });
    expect(searches).toHaveLength(0);
  });
});
