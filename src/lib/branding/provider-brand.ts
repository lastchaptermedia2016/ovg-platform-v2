/**
 * The provider brand: the reseller a tenant buys from.
 *
 * Client-facing surfaces (the client console, the widget's "Powered by" line,
 * the client co-pilot) credit the provider, never the platform. A reseller's
 * customers therefore see only that reseller's name and logo, and the
 * platform's own customers see the platform's direct reseller.
 *
 * Pure and dependency-light, so both server routes and 'use client'
 * components can import it.
 */

import { z } from 'zod';
import { brandFromReseller, toBrandColor, type EmailBrand } from '@/lib/email/templates/brand';

/** Name, accent colour and logo of the provider (same shape as the email brand). */
export type ProviderBrand = EmailBrand;

/**
 * The PostgREST embed that reads a tenant's provider through the one foreign
 * key tenants.reseller_id -> resellers.id. Use it inside a tenants select.
 */
export const TENANT_PROVIDER_EMBED =
  'provider:resellers!tenants_reseller_id_fkey(name, logo_url, branding_colors, branding)';

const jsonObject = z.record(z.unknown()).nullable().catch(null);

const ProviderRowSchema = z.object({
  name: z.string(),
  logo_url: z.string().nullable().catch(null),
  branding_colors: jsonObject,
  branding: jsonObject,
});

/**
 * Builds the provider brand from an embedded reseller row. Returns null when
 * the row is missing, unreadable for this caller (RLS), or has no name, so a
 * caller never falls back to a hardcoded brand.
 */
export function providerBrandFromRow(row: unknown): ProviderBrand | null {
  const parsed = ProviderRowSchema.safeParse(row);
  if (!parsed.success || !parsed.data.name.trim()) return null;
  return brandFromReseller(parsed.data);
}

function readColor(source: Record<string, unknown> | null, key: string): string | null {
  const value = source?.[key];
  return typeof value === 'string' ? toBrandColor(value.trim()) : null;
}

/**
 * The provider's panel border colour for the Night studio theme:
 * branding_colors.border first, then branding.border. Null when the row has
 * none or cannot be read, and the panels then keep the neutral line, so a
 * client never gets another brand's border.
 */
export function providerBorderFromRow(row: unknown): string | null {
  const parsed = ProviderRowSchema.safeParse(row);
  if (!parsed.success) return null;
  return readColor(parsed.data.branding_colors, 'border') ?? readColor(parsed.data.branding, 'border');
}
