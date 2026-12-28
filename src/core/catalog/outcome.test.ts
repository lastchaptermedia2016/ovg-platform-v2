import { describe, expect, it } from 'vitest';
import { isOrderable, lookupOutcome } from './outcome';
import type { CatalogProduct, CatalogVariant } from './types';

function product(overrides: Partial<CatalogProduct>): CatalogProduct {
  return {
    id: '1',
    name: 'Drill',
    sku: null,
    price: '1299.00',
    currency: 'ZAR',
    stockStatus: 'in_stock',
    stockQuantity: null,
    permalink: null,
    brands: [],
    variants: [],
    ...overrides,
  };
}

function variant(stockStatus: CatalogVariant['stockStatus']): CatalogVariant {
  return { id: stockStatus, label: stockStatus, sku: null, price: null, stockStatus, stockQuantity: null };
}

describe('lookupOutcome', () => {
  it('is no_match when nothing came back, never out_of_stock', () => {
    expect(lookupOutcome([])).toBe('no_match');
  });

  it('is in_stock when any match can be ordered now', () => {
    expect(lookupOutcome([product({ stockStatus: 'out_of_stock' }), product({ id: '2' })])).toBe('in_stock');
    expect(lookupOutcome([product({ stockStatus: 'on_backorder' })])).toBe('in_stock');
  });

  it('is out_of_stock only when every match is sold out', () => {
    expect(
      lookupOutcome([product({ stockStatus: 'out_of_stock' }), product({ id: '2', stockStatus: 'out_of_stock' })])
    ).toBe('out_of_stock');
  });
});

describe('isOrderable', () => {
  it('goes by the variants when a product has them', () => {
    expect(isOrderable(product({ variants: [variant('out_of_stock'), variant('out_of_stock')] }))).toBe(false);
    expect(
      isOrderable(product({ stockStatus: 'out_of_stock', variants: [variant('out_of_stock'), variant('in_stock')] }))
    ).toBe(true);
  });
});
