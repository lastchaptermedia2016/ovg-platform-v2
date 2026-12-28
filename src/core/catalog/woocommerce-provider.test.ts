import { describe, expect, it } from 'vitest';
import { CatalogError } from './types';
import { createWooCommerceProvider, decodeHtmlEntities, normalizeStoreUrl } from './woocommerce-provider';

// Recorded-shape WooCommerce REST v3 responses (trimmed to the fields we read).
const PRODUCTS = [
  {
    id: 11,
    name: 'Bosch GSB 18V Drill &#8211; Kit',
    sku: 'BOSCH-GSB18',
    price: '1299.00',
    status: 'publish',
    catalog_visibility: 'visible',
    type: 'simple',
    stock_status: 'instock',
    stock_quantity: 12,
    permalink: 'https://shop.example.co.za/product/bosch-gsb18/',
    variations: [],
    brands: [{ id: 7, name: 'Bosch', slug: 'bosch' }],
  },
  {
    id: 12,
    name: 'Makita Drill',
    sku: '',
    brands: [{ id: 8, name: 'Makita &amp; Co', slug: 'makita' }, { id: 9, name: '  ', slug: 'blank' }],
    price: '999.00',
    status: 'publish',
    catalog_visibility: 'visible',
    type: 'simple',
    stock_status: 'outofstock',
    stock_quantity: 0,
    permalink: 'https://shop.example.co.za/product/makita/',
    variations: [],
  },
  {
    id: 13,
    name: 'Drill Bit Set',
    sku: 'BITS',
    price: '',
    status: 'publish',
    catalog_visibility: 'catalog',
    type: 'variable',
    stock_status: 'instock',
    stock_quantity: null,
    permalink: 'https://shop.example.co.za/product/bits/',
    variations: [131, 132],
  },
  {
    id: 14,
    name: 'Hidden Drill',
    price: '10.00',
    status: 'publish',
    catalog_visibility: 'hidden',
    type: 'simple',
    stock_status: 'instock',
  },
  {
    id: 15,
    name: 'Draft Drill',
    price: '10.00',
    status: 'draft',
    catalog_visibility: 'visible',
    type: 'simple',
    stock_status: 'instock',
  },
  {
    id: 16,
    name: 'Backorder Drill',
    sku: 'BO-1',
    price: '450.00',
    status: 'publish',
    catalog_visibility: 'visible',
    type: 'simple',
    stock_status: 'onbackorder',
    stock_quantity: null,
  },
];

const VARIATIONS_13 = [
  {
    id: 131,
    sku: 'BITS-METAL',
    price: '199.00',
    status: 'publish',
    stock_status: 'instock',
    stock_quantity: 4,
    attributes: [{ id: 1, name: 'Material', option: 'Metal' }],
  },
  {
    id: 132,
    sku: 'BITS-WOOD',
    price: '149.00',
    status: 'publish',
    stock_status: 'outofstock',
    stock_quantity: 0,
    attributes: [{ id: 1, name: 'Material', option: 'Wood &amp; Plastic' }],
  },
];

interface Seen {
  url: string;
  method: string | undefined;
  auth: string | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fakeStore(overrides: Partial<Record<'products' | 'currency' | 'variations', () => Response>> = {}) {
  const seen: Seen[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    seen.push({ url, method: init?.method, auth: headers.get('Authorization') });
    const path = new URL(url).pathname;
    if (path.endsWith('/data/currencies/current')) {
      return overrides.currency ? overrides.currency() : json({ code: 'ZAR', name: 'South African rand', symbol: 'R' });
    }
    if (path.endsWith('/products/13/variations')) {
      return overrides.variations ? overrides.variations() : json(VARIATIONS_13);
    }
    if (path.endsWith('/products')) {
      return overrides.products ? overrides.products() : json(PRODUCTS);
    }
    return json({ code: 'rest_no_route' }, 404);
  };
  return { fetchImpl, seen };
}

const CREDS = {
  storeUrl: 'https://shop.example.co.za/',
  consumerKey: 'ck_test',
  consumerSecret: 'cs_test',
};

describe('normalizeStoreUrl', () => {
  it('drops a trailing slash, query and hash, and keeps a sub-folder', () => {
    expect(normalizeStoreUrl('https://shop.example.co.za/')).toBe('https://shop.example.co.za');
    expect(normalizeStoreUrl(' https://example.co.za/shop/?x=1#top ')).toBe('https://example.co.za/shop');
  });

  it('refuses plain http and garbage', () => {
    expect(() => normalizeStoreUrl('http://shop.example.co.za')).toThrow(CatalogError);
    expect(() => normalizeStoreUrl('not a url')).toThrow(CatalogError);
  });
});

describe('decodeHtmlEntities', () => {
  it('decodes numeric, hex and common named entities', () => {
    expect(decodeHtmlEntities('A &#8211; B &#x27;C&#x27; &amp; D')).toBe("A – B 'C' & D");
    expect(decodeHtmlEntities('&unknown; stays')).toBe('&unknown; stays');
  });
});

describe('createWooCommerceProvider.searchProducts', () => {
  it('maps in-stock, out-of-stock, variable and backorder products and hides hidden or draft ones', async () => {
    const { fetchImpl } = fakeStore();
    const provider = createWooCommerceProvider(CREDS, { fetchImpl });
    const { products } = await provider.searchProducts('drill', 5);

    expect(products.map((p) => p.id)).toEqual(['11', '12', '13', '16']);

    const bosch = products[0];
    expect(bosch).toMatchObject({
      name: 'Bosch GSB 18V Drill – Kit',
      sku: 'BOSCH-GSB18',
      price: '1299.00',
      currency: 'ZAR',
      stockStatus: 'in_stock',
      stockQuantity: 12,
      brands: ['Bosch'],
      variants: [],
    });

    // WooCommerce 9.6+ returns brands; names are decoded and blanks dropped.
    expect(products[1]).toMatchObject({ sku: null, stockStatus: 'out_of_stock', brands: ['Makita & Co'] });
    // A store without brands (older WooCommerce) gives an empty list.
    expect(products[2].brands).toEqual([]);

    const bits = products[2];
    expect(bits.price).toBeNull();
    expect(bits.variants).toEqual([
      { id: '131', label: 'Metal', sku: 'BITS-METAL', price: '199.00', stockStatus: 'in_stock', stockQuantity: 4 },
      { id: '132', label: 'Wood & Plastic', sku: 'BITS-WOOD', price: '149.00', stockStatus: 'out_of_stock', stockQuantity: 0 },
    ]);

    expect(products[3]).toMatchObject({ stockStatus: 'on_backorder', stockQuantity: null });
  });

  it('sends only GET requests, with Basic auth and published-only filters', async () => {
    const { fetchImpl, seen } = fakeStore();
    const provider = createWooCommerceProvider(CREDS, { fetchImpl });
    await provider.searchProducts('drill', 3);

    expect(seen.length).toBeGreaterThan(0);
    for (const call of seen) {
      expect(call.method).toBe('GET');
      expect(call.auth).toBe(`Basic ${Buffer.from('ck_test:cs_test').toString('base64')}`);
      // Keys must never travel in the URL, where they end up in logs.
      expect(call.url).not.toContain('consumer_key');
      expect(call.url).not.toContain('ck_test');
    }
    const productCall = seen.find((c) => new URL(c.url).pathname === '/wp-json/wc/v3/products');
    expect(productCall).toBeDefined();
    const params = new URL(productCall!.url).searchParams;
    expect(params.get('search')).toBe('drill');
    expect(params.get('per_page')).toBe('3');
    expect(params.get('status')).toBe('publish');
  });

  it('reads the store currency once per provider', async () => {
    const { fetchImpl, seen } = fakeStore();
    const provider = createWooCommerceProvider(CREDS, { fetchImpl });
    await provider.searchProducts('drill', 5);
    await provider.searchProducts('saw', 5);
    expect(seen.filter((c) => c.url.includes('/data/currencies/current'))).toHaveLength(1);
  });

  it('still answers when the currency cannot be read', async () => {
    const { fetchImpl } = fakeStore({ currency: () => json({ code: 'woocommerce_rest_cannot_view' }, 403) });
    const provider = createWooCommerceProvider(CREDS, { fetchImpl });
    const { products } = await provider.searchProducts('drill', 5);
    expect(products[0].currency).toBeNull();
  });

  it('turns a refused key into an auth error', async () => {
    const { fetchImpl } = fakeStore({ products: () => json({ code: 'woocommerce_rest_cannot_view' }, 401) });
    const provider = createWooCommerceProvider(CREDS, { fetchImpl });
    await expect(provider.searchProducts('drill', 5)).rejects.toMatchObject({ kind: 'auth' });
  });

  it('turns a slow store into a timeout error', async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const provider = createWooCommerceProvider(CREDS, { fetchImpl, timeoutMs: 20 });
    await expect(provider.searchProducts('drill', 5)).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('turns a network failure into an unreachable error', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const provider = createWooCommerceProvider(CREDS, { fetchImpl });
    await expect(provider.searchProducts('drill', 5)).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('rejects an unexpected response shape instead of guessing', async () => {
    const { fetchImpl } = fakeStore({ products: () => json({ not: 'a list' }) });
    const provider = createWooCommerceProvider(CREDS, { fetchImpl });
    await expect(provider.searchProducts('drill', 5)).rejects.toMatchObject({ kind: 'bad_response' });
  });
});
