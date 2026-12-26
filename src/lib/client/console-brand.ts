import type { SupabaseClient } from '@supabase/supabase-js';
import { TENANT_PROVIDER_EMBED, providerBorderFromRow, providerBrandFromRow, type ProviderBrand } from '@/lib/branding/provider-brand';

/** What the client console header and footer show for the open tenant. */
export interface ClientConsoleBrand {
  /** The client's own business name (tenants.name). */
  businessName: string | null;
  /** The reseller the client buys from, or null when it cannot be read. */
  provider: ProviderBrand | null;
  /** The reseller's panel border colour (branding_colors.border), or null for the neutral line. */
  panelBorder: string | null;
}

/**
 * Reads the client console's branding for a tenant the signed-in user has
 * already resolved (see resolveClientTenant). The reseller row is readable to
 * its own clients under RLS (public.can_read_reseller), so this runs with the
 * user's browser session. On any failure it returns nulls, and the console
 * shows no brand rather than a hardcoded one.
 */
export async function loadClientConsoleBrand(
  client: SupabaseClient,
  tenantId: string,
): Promise<ClientConsoleBrand> {
  const { data, error } = await client
    .from('tenants')
    .select(`name, ${TENANT_PROVIDER_EMBED}`)
    .eq('id', tenantId)
    .maybeSingle();

  if (error || !data) return { businessName: null, provider: null, panelBorder: null };

  const row = data as { name?: unknown; provider?: unknown };
  const businessName = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : null;
  const provider = providerBrandFromRow(row.provider);
  return { businessName, provider, panelBorder: provider ? providerBorderFromRow(row.provider) : null };
}
