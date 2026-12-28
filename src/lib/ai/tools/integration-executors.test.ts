import { beforeEach, describe, expect, it } from 'vitest';
import { encryptSecret } from '@/lib/security/integration-secrets';
import { clearCatalogCache } from '@/core/catalog/catalog-service';
import type { CatalogProvider } from '@/core/catalog/types';
import type { WooCommerceCredentials } from '@/core/catalog/woocommerce-provider';
import { executeIntegrationTool } from './integration-executors';
import { resolveActiveTools } from './integration-tools';

function liveInventory(key: string): Record<string, unknown> {
  return {
    enabled: true,
    inventoryProvider: 'WooCommerce',
    storeUrl: 'https://shop.example.co.za',
    wooConsumerKey: encryptSecret(key),
    wooConsumerSecret: encryptSecret(`${key}-secret`),
  };
}

beforeEach(() => clearCatalogCache());

describe('executeIntegrationTool: search_catalog', () => {
  it('answers from the real lookup for the calling tenant only', async () => {
    const used: WooCommerceCredentials[] = [];
    const createProvider = (credentials: WooCommerceCredentials): CatalogProvider => {
      used.push(credentials);
      return {
        async searchProducts() {
          return {
            products: [
              {
                id: '1',
                name: 'Drill',
                sku: null,
                price: '1299.00',
                currency: 'ZAR',
                stockStatus: 'in_stock',
                stockQuantity: 2,
                permalink: null,
                brands: [],
                variants: [],
              },
            ],
          };
        },
      };
    };
    const result = await executeIntegrationTool(
      { name: 'search_catalog', arguments: { query: 'drill' } },
      {
        tenantId: 'tenant-a',
        integrations: { 'live-inventory': liveInventory('ck_a') },
        catalogDeps: { createProvider },
      }
    );
    expect(result.ok).toBe(true);
    expect(result.message).toBe('I found one match: Drill at R1,299.00, in stock, 2 available.');
    expect(result.detail).toMatchObject({ query: 'drill', outcome: 'in_stock' });
    expect(used.map((c) => c.consumerKey)).toEqual(['ck_a']);
  });

  it('reports a no-match as its own case, not as out of stock', async () => {
    const createProvider = (): CatalogProvider => ({
      async searchProducts() {
        return { products: [] };
      },
    });
    const result = await executeIntegrationTool(
      { name: 'search_catalog', arguments: { query: 'posh coatless throw' } },
      {
        tenantId: 'tenant-a',
        integrations: { 'live-inventory': liveInventory('ck_a') },
        catalogDeps: { createProvider },
      }
    );
    expect(result.ok).toBe(true);
    expect(result.detail).toEqual({ query: 'posh coatless throw', outcome: 'no_match', products: [] });
    expect(result.message).not.toMatch(/out of stock/i);
  });

  it('says the store is not connected instead of inventing results', async () => {
    const result = await executeIntegrationTool(
      { name: 'search_catalog', arguments: { query: 'drill' } },
      { tenantId: 'tenant-a', integrations: { 'live-inventory': { enabled: true } } }
    );
    expect(result.ok).toBe(false);
    expect(result.message).not.toMatch(/found/i);
    expect(result.detail).toMatchObject({ error: 'not_configured' });
  });

  it('asks which product when the query is empty', async () => {
    const result = await executeIntegrationTool(
      { name: 'search_catalog', arguments: {} },
      { tenantId: 'tenant-a', integrations: { 'live-inventory': liveInventory('ck_a') } }
    );
    expect(result).toEqual({ ok: false, message: 'Which product should I look up?' });
  });
});

describe('resolveActiveTools: live-inventory', () => {
  it('exposes search_catalog only with a full store connection', () => {
    const names = (cfg: Record<string, unknown>) =>
      resolveActiveTools({ 'live-inventory': cfg }).map((t) => t.name);
    expect(names({ enabled: true })).toEqual([]);
    expect(names({ inventoryApi: 'https://api.example.com/products' })).toEqual([]);
    expect(names(liveInventory('ck'))).toEqual(['search_catalog']);
    expect(
      names({
        inventoryProvider: 'WooCommerce',
        storeUrl: 'https://shop.example.co.za',
        wooConsumerKey: { isConfigured: true },
        wooConsumerSecret: { isConfigured: true },
      })
    ).toEqual(['search_catalog']);
  });
});
