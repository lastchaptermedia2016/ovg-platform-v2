import { PLATFORM_BRAND, platformWordmarkParts } from '@/config/platform-brand';

/**
 * The name in a "Powered by" credit. The platform's own name gets its
 * wordmark, with the accent word in the platform's accent colour; a
 * reseller's name is shown as they set it, in the surrounding text colour.
 */
export function ProviderCredit({ name }: { name: string }) {
  const parts = platformWordmarkParts(name);
  if (!parts) return <>{name}</>;
  return (
    <>
      {parts.lead} <span style={{ color: PLATFORM_BRAND.colors.accent }}>{parts.accent}</span>
    </>
  );
}
