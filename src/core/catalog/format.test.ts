import { describe, expect, it } from 'vitest';
import { formatCatalogAnswer, formatCatalogFailure, formatPrice } from './format';
import { CatalogError, type CatalogProduct } from './types';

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
    variants: [],
    ...overrides,
  };
}

describe('formatPrice', () => {
  it('uses the narrow currency symbol', () => {
    expect(formatPrice('1299', 'ZAR')).toBe('R1,299.00');
    expect(formatPrice('45', 'USD')).toBe('$45.00');
  });
  it('handles missing or odd values', () => {
    expect(formatPrice(null, 'ZAR')).toBeNull();
    expect(formatPrice('abc', 'ZAR')).toBeNull();
    expect(formatPrice('10', null)).toBe('10.00');
  });
});

describe('formatCatalogAnswer', () => {
  it('says plainly when nothing matches', () => {
    expect(formatCatalogAnswer('gold taps', { products: [] })).toBe(
      'I couldn\'t find anything matching "gold taps" in the store.'
    );
  });

  it('reads price and stock for one product', () => {
    expect(
      formatCatalogAnswer('drill', { products: [product({ stockQuantity: 12 })] })
    ).toBe('I found one match: Drill at R1,299.00, in stock, 12 available.');
  });

  it('reads at most three products and counts the rest', () => {
    const products = ['A', 'B', 'C', 'D', 'E'].map((name, i) =>
      product({ id: String(i), name, stockStatus: i === 1 ? 'out_of_stock' : i === 2 ? 'on_backorder' : 'in_stock' })
    );
    expect(formatCatalogAnswer('x', { products })).toBe(
      'I found 5 matches: A at R1,299.00, in stock; B at R1,299.00, out of stock; C at R1,299.00, on backorder; and 2 more.'
    );
  });

  it('describes variants by what is available and what is sold out', () => {
    const p = product({
      name: 'Bits',
      price: null,
      variants: [
        { id: 'a', label: 'Metal', sku: null, price: '199', stockStatus: 'in_stock', stockQuantity: 4 },
        { id: 'b', label: 'Wood', sku: null, price: '149', stockStatus: 'out_of_stock', stockQuantity: 0 },
      ],
    });
    expect(formatCatalogAnswer('bits', { products: [p] })).toBe(
      'I found one match: Bits, available in Metal, sold out in Wood.'
    );
  });
});

describe('formatCatalogFailure', () => {
  it('never claims a stock level', () => {
    for (const kind of ['not_configured', 'auth', 'timeout', 'unreachable', 'bad_response'] as const) {
      const text = formatCatalogFailure(new CatalogError(kind, 'x'));
      expect(text).toMatch(/can't/);
      expect(text).not.toMatch(/in stock|available/);
    }
    expect(formatCatalogFailure(new Error('boom'))).toMatch(/can't reach the store/);
  });
});
