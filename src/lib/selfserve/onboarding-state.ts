import type { SupabaseClient } from '@supabase/supabase-js';
import { NoClientTenantError, resolveClientTenant } from '@/lib/client/resolveClientTenant';

/**
 * Where a signed-in user stands with self-serve onboarding.
 * - has_tenant: they already have a client console to open.
 * - staff: reseller staff with no client picked; onboarding is not for them.
 * - needs_onboarding: a new customer who still has to set up their account.
 */
export type OnboardingState =
  | { kind: 'has_tenant'; tenantId: string }
  | { kind: 'staff'; resellerSlug: string | null }
  | { kind: 'needs_onboarding' };

/**
 * Decides with the signed-in server client, so the database (RLS and
 * resolve_client_tenant) answers for this user only. Throws on database
 * errors, so a failed read never sends an existing client to onboarding.
 */
export async function getOnboardingState(supabase: SupabaseClient, userId: string): Promise<OnboardingState> {
  const resolved = await resolveClientTenant(supabase);
  if (resolved.data) return { kind: 'has_tenant', tenantId: resolved.data };
  if (resolved.error && !(resolved.error instanceof NoClientTenantError)) {
    throw resolved.error;
  }

  const { data: staffLinks, error: staffError } = await supabase
    .from('user_resellers')
    .select('resellers(slug)')
    .eq('user_id', userId)
    .limit(1);
  if (staffError) throw staffError;

  if (staffLinks && staffLinks.length > 0) {
    return { kind: 'staff', resellerSlug: readResellerSlug(staffLinks[0]) };
  }
  return { kind: 'needs_onboarding' };
}

function readResellerSlug(link: unknown): string | null {
  if (typeof link !== 'object' || link === null) return null;
  const reseller = (link as Record<string, unknown>).resellers;
  const row = Array.isArray(reseller) ? reseller[0] : reseller;
  if (typeof row !== 'object' || row === null) return null;
  const slug = (row as Record<string, unknown>).slug;
  return typeof slug === 'string' && slug ? slug : null;
}
