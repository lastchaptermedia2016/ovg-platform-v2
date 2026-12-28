import { CatalogError, type CatalogProduct, type CatalogSearchResult, type CatalogVariant } from './types';

// ────────────────────────────────────────────────────────────────────
// Spoken answers for catalog results
// ────────────────────────────────────────────────────────────────────
// Short sentences that read well aloud (console voice today, phone next).
// The structured result travels beside the text, so a screen can show more.

export const SPOKEN_PRODUCT_LIMIT = 3;
const SPOKEN_VARIANT_LIMIT = 4;

export function formatPrice(price: string | null, currency: string | null): string | null {
  if (price === null) return null;
  const amount = Number(price);
  if (!Number.isFinite(amount)) return null;
  if (currency) {
    try {
      // Build "R1,299.00" from parts so the result doesn't depend on whether
      // the runtime's ICU data puts a space after a letter symbol.
      const parts = new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
        currencyDisplay: 'narrowSymbol',
      }).formatToParts(amount);
      const symbol = parts.find((p) => p.type === 'currency')?.value ?? currency;
      const sign = parts.some((p) => p.type === 'minusSign') ? '-' : '';
      const number = parts
        .filter((p) => p.type === 'integer' || p.type === 'group' || p.type === 'decimal' || p.type === 'fraction')
        .map((p) => p.value)
        .join('');
      return `${sign}${symbol}${number}`;
    } catch {
      // Unknown currency code: fall through to a plain number with the code.
      return `${amount.toFixed(2)} ${currency}`;
    }
  }
  return amount.toFixed(2);
}

function stockPhrase(status: CatalogVariant['stockStatus'], quantity: number | null): string {
  switch (status) {
    case 'out_of_stock':
      return 'out of stock';
    case 'on_backorder':
      return 'on backorder';
    default:
      return quantity !== null && quantity > 0 ? `in stock, ${quantity} available` : 'in stock';
  }
}

function listPhrase(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function describeVariants(product: CatalogProduct): string {
  const available = product.variants.filter((v) => v.stockStatus !== 'out_of_stock');
  const soldOut = product.variants.filter((v) => v.stockStatus === 'out_of_stock');
  if (available.length === 0) return 'out of stock in every option';
  const names = available.slice(0, SPOKEN_VARIANT_LIMIT).map((v) => v.label);
  const more = available.length - names.length;
  let text = `available in ${listPhrase(names)}${more > 0 ? ` and ${more} more` : ''}`;
  if (soldOut.length > 0) {
    text += `, sold out in ${listPhrase(soldOut.slice(0, SPOKEN_VARIANT_LIMIT).map((v) => v.label))}`;
  }
  return text;
}

function describeProduct(product: CatalogProduct): string {
  const price = formatPrice(product.price, product.currency);
  const stock =
    product.variants.length > 0
      ? describeVariants(product)
      : stockPhrase(product.stockStatus, product.stockQuantity);
  return price ? `${product.name} at ${price}, ${stock}` : `${product.name}, ${stock}`;
}

export function formatCatalogAnswer(query: string, result: CatalogSearchResult): string {
  const products = result.products;
  if (result.outcome === 'no_match' || products.length === 0) {
    // Not "out of stock": by voice a no-match is usually a misheard name.
    return `I couldn't find "${query}" in the store. Could you check the name, or spell the brand for me?`;
  }
  const spoken = products.slice(0, SPOKEN_PRODUCT_LIMIT).map(describeProduct);
  const more = products.length - spoken.length;
  const lead = products.length === 1 ? 'I found one match' : `I found ${products.length} matches`;
  return `${lead}: ${spoken.join('; ')}${more > 0 ? `; and ${more} more` : ''}.`;
}

/** What to say when the lookup fails. Never claims a stock level. */
export function formatCatalogFailure(err: unknown): string {
  const kind = err instanceof CatalogError ? err.kind : 'unreachable';
  switch (kind) {
    case 'not_configured':
      return "The store connection isn't set up yet, so I can't check live stock or prices.";
    case 'auth':
      return "The store didn't accept its API key, so I can't check live stock right now. The store connection needs a new read-only key.";
    case 'timeout':
      return "The store is slow to answer right now, so I can't confirm stock or prices. Please try again in a moment.";
    default:
      return "I can't reach the store right now, so I can't confirm stock or prices.";
  }
}
