// ────────────────────────────────────────────────────────────────────
// Live-inventory readiness (pure, no crypto)
// ────────────────────────────────────────────────────────────────────
// Decides whether a tenant's saved live-inventory config holds everything a
// lookup needs. It accepts a stored encrypted envelope or the sanitised
// `{ isConfigured: true }` flag, so the server tool gate and the console UI
// agree on what "connected" means.

export const CATALOG_PROVIDERS = ['WooCommerce'] as const;
export type CatalogProviderName = (typeof CATALOG_PROVIDERS)[number];

function isSecretPresent(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.isConfigured === true) return true;
  return v.v === 1 && typeof v.iv === 'string' && typeof v.tag === 'string' && typeof v.data === 'string';
}

export function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '') return false;
  try {
    return new URL(value.trim()).protocol === 'https:';
  } catch {
    return false;
  }
}

export function hasLiveInventoryCredentials(
  config: Record<string, unknown> | null | undefined
): boolean {
  if (!config) return false;
  const provider = config.inventoryProvider;
  if (typeof provider !== 'string' || !(CATALOG_PROVIDERS as readonly string[]).includes(provider)) {
    return false;
  }
  return (
    isHttpsUrl(config.storeUrl) &&
    isSecretPresent(config.wooConsumerKey) &&
    isSecretPresent(config.wooConsumerSecret)
  );
}
