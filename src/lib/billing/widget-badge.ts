import { supabaseAdmin } from '@/lib/supabase/admin';
import { getTenantBySlug } from '@/core/tenant/db';
import { z } from 'zod';
import { getTenantEntitlements } from './entitlements';

const ResellerNameSchema = z.object({ name: z.string() });

/**
 * The "Powered by" line under a widget's chat.
 *
 * Plans without the badge_off feature show it; the name is the reseller the
 * client signed up through (for a direct account, the platform's own direct
 * reseller), read from the database. Accounts that are not capped (managed
 * clients and demo tenants) have every feature, so they show no badge.
 *
 * Returns the name to show, or null for no badge. A failed lookup shows no
 * badge: the badge is promotion, never worth taking a widget down for.
 */
export async function widgetPoweredBy(tenantIdentifier: string): Promise<string | null> {
  try {
    const tenant = await getTenantBySlug(tenantIdentifier, supabaseAdmin);
    if (!tenant) return null;
    const entitlements = await getTenantEntitlements(tenant.id);
    if (entitlements.features.badge_off || !tenant.reseller_id) return null;
    const { data, error } = await supabaseAdmin
      .from('resellers')
      .select('name')
      .eq('id', tenant.reseller_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const row = ResellerNameSchema.safeParse(data);
    const name = row.success ? row.data.name.trim() : '';
    return name ? name : null;
  } catch (err) {
    console.error('[widget] badge lookup failed; showing no badge:', err instanceof Error ? err.message : err);
    return null;
  }
}
