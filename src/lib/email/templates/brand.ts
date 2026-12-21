import { isValidHexColor, normalizeHexColor } from '@/lib/colors';
import type { ResellerRecord } from '@/types/database';

/**
 * The brand an email is sent under. Always built from a database record
 * (see brandFromReseller), never from constants, so a reseller's customers
 * get the reseller's name and colours and direct customers get the platform's.
 */
export interface EmailBrand {
  /** Shown in the header, subject lines and footer. */
  name: string;
  /** Six-digit hex accent for the header rule and button, or null for neutral styling. */
  primaryColor: string | null;
  /** Absolute https URL of the logo, or null to show the name as text. */
  logoUrl: string | null;
}

function readField(source: Record<string, unknown> | null | undefined, key: string): string | null {
  const value = source?.[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** Normalises a colour to #rrggbb, or null when it is not a hex colour. */
export function toBrandColor(value: string | null | undefined): string | null {
  if (!value || !isValidHexColor(value)) return null;
  return normalizeHexColor(value);
}

/** Keeps only absolute https URLs, so an email never loads an insecure or relative image. */
export function toHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

type ResellerBrandSource = Pick<ResellerRecord, 'name' | 'logo_url' | 'branding_colors' | 'branding'>;

/**
 * Builds the email brand from a reseller row. Reads branding_colors.primary
 * first and falls back to branding.primary; reads logo_url first and falls back
 * to branding.logo_url, matching how the live schema stores branding.
 */
export function brandFromReseller(reseller: ResellerBrandSource): EmailBrand {
  const name = reseller.name.trim();
  if (!name) throw new Error('brandFromReseller: the reseller record has no name.');

  return {
    name,
    primaryColor:
      toBrandColor(readField(reseller.branding_colors, 'primary')) ??
      toBrandColor(readField(reseller.branding, 'primary')),
    logoUrl: toHttpsUrl(reseller.logo_url) ?? toHttpsUrl(readField(reseller.branding, 'logo_url')),
  };
}
