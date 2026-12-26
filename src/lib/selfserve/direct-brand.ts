import { PLATFORM_BRAND, brandName } from '@/config/platform-brand';
import { providerBorderFromRow } from '@/lib/branding/provider-brand';
import { brandFromReseller } from '@/lib/email/templates/brand';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { ResellerRecord } from '@/types/database';

/**
 * The look of the self-serve pages (sign-up and onboarding).
 *
 * Direct customers sign up under the direct reseller named in
 * platform_settings.direct_reseller_id, so its name, colour and logo come from
 * that reseller's row. Anything the row leaves empty, or the whole brand when
 * the setting is missing, falls back to the platform brand in
 * config/platform-brand.ts.
 */
export interface SelfServeBrand {
  name: string;
  /** Six-digit hex colour for buttons and links. */
  accentColor: string;
  /**
   * The picture behind the glass, from /public, or null for the plain dark
   * backdrop. The self-serve pages always belong to the direct reseller, the
   * platform itself, so they use the platform's picture.
   */
  backdropImage: string | null;
  /** Hex colour for the glass panels' hairline, or null for the neutral line. */
  panelBorder: string | null;
  logo: {
    src: string;
    alt: string;
    /** Draw on a light plate: the artwork is dark on its own light background. */
    onPlate: boolean;
    /** True for an absolute URL from the database, false for a file under /public. */
    remote: boolean;
  };
}

type ResellerBrandRow = Pick<ResellerRecord, 'name' | 'logo_url' | 'branding_colors' | 'branding'>;

export function platformSelfServeBrand(): SelfServeBrand {
  const name = brandName();
  return {
    name,
    accentColor: PLATFORM_BRAND.colors.accent,
    backdropImage: PLATFORM_BRAND.backdropImage,
    panelBorder: PLATFORM_BRAND.colors.border,
    logo: {
      src: PLATFORM_BRAND.logo.src,
      alt: PLATFORM_BRAND.logo.alt,
      onPlate: PLATFORM_BRAND.logo.artwork === 'light',
      remote: false,
    },
  };
}

/** Builds the brand from the direct reseller's row, filling gaps from the platform brand. */
export function selfServeBrandFromReseller(row: ResellerBrandRow | null): SelfServeBrand {
  const fallback = platformSelfServeBrand();
  if (!row || !row.name.trim()) return fallback;

  const fromRow = brandFromReseller(row);
  return {
    name: fromRow.name,
    accentColor: fromRow.primaryColor ?? fallback.accentColor,
    backdropImage: fallback.backdropImage,
    panelBorder: providerBorderFromRow(row) ?? fallback.panelBorder,
    logo: fromRow.logoUrl
      ? { src: fromRow.logoUrl, alt: fromRow.name, onPlate: false, remote: true }
      : { ...fallback.logo, alt: fromRow.name },
  };
}

/** Reads platform_settings.direct_reseller_id and that reseller's branding. Server only. */
export async function loadSelfServeBrand(): Promise<SelfServeBrand> {
  const { data: setting, error: settingError } = await supabaseAdmin
    .from('platform_settings')
    .select('value')
    .eq('key', 'direct_reseller_id')
    .maybeSingle();

  const resellerId = typeof setting?.value === 'string' ? setting.value : null;
  if (settingError || !resellerId) {
    if (settingError) console.error('[self-serve] reading direct_reseller_id failed', settingError.message);
    return platformSelfServeBrand();
  }

  const { data: reseller, error: resellerError } = await supabaseAdmin
    .from('resellers')
    .select('name, logo_url, branding_colors, branding')
    .eq('id', resellerId)
    .maybeSingle();

  if (resellerError) {
    console.error('[self-serve] reading the direct reseller failed', resellerError.message);
    return platformSelfServeBrand();
  }

  return selfServeBrandFromReseller(parseResellerBrandRow(reseller));
}

function parseResellerBrandRow(value: unknown): ResellerBrandRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.name !== 'string') return null;
  return {
    name: row.name,
    logo_url: typeof row.logo_url === 'string' ? row.logo_url : null,
    branding_colors: isRecord(row.branding_colors) ? row.branding_colors : null,
    branding: isRecord(row.branding) ? row.branding : null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
