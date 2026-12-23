import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';

/** How the signed-in user reaches the tenant. */
export type ClientTenantAccess = 'member' | 'staff';

export interface ResolveClientTenantResult {
  /** tenants.id (UUID primary key), or null when the user has no tenant. */
  data: string | null;
  widget_config: Record<string, unknown> | null;
  resellerId: string | null;
  resellerSlug: string | null;
  access: ClientTenantAccess | null;
  error: PostgrestError | Error | null;
}

interface ResolveClientTenantRow {
  tenant_id: string | null;
  reseller_id: string | null;
  reseller_slug: string | null;
  access: string | null;
}

/** The signed-in user has no client tenant yet (a new self-serve customer goes to onboarding). */
export class NoClientTenantError extends Error {
  constructor() {
    super('No tenant found for this user');
    this.name = 'NoClientTenantError';
  }
}

const EMPTY: Omit<ResolveClientTenantResult, 'error'> = {
  data: null,
  widget_config: null,
  resellerId: null,
  resellerSlug: null,
  access: null,
};

/**
 * The tenant the client console opens for the signed-in user.
 *
 * The database decides (public.resolve_client_tenant, keyed on auth.uid()):
 * a client opens a tenant of their own billing account, and reseller staff open
 * the client they picked (or their reseller's first client). Nothing here
 * trusts a tenant id from the browser, and a user can never resolve a tenant
 * that public.can_access_tenant() would refuse.
 *
 * @param supabase Server route handlers must pass the signed-in server client
 *   (createAuthClient()); client components may omit it to use the browser
 *   client, which carries the user's session.
 */
export async function resolveClientTenant(
  supabase?: SupabaseClient,
): Promise<ResolveClientTenantResult> {
  const client = supabase ?? createClient();

  const { data: rows, error: rpcError } = await client.rpc('resolve_client_tenant');
  if (rpcError) {
    return { ...EMPTY, error: rpcError };
  }

  const row = (Array.isArray(rows) ? rows[0] : rows) as ResolveClientTenantRow | null | undefined;
  if (!row?.tenant_id) {
    return { ...EMPTY, error: new NoClientTenantError() };
  }

  const { data: tenant, error: tenantError } = await client
    .from('tenants')
    .select('id, widget_config')
    .eq('id', row.tenant_id)
    .maybeSingle();

  if (tenantError) {
    return { ...EMPTY, error: tenantError };
  }
  if (!tenant) {
    return { ...EMPTY, error: new Error('Tenant not readable for this user') };
  }

  return {
    data: tenant.id as string,
    widget_config: (tenant.widget_config as Record<string, unknown> | null | undefined) ?? null,
    resellerId: row.reseller_id ?? null,
    resellerSlug: row.reseller_slug ?? null,
    access: row.access === 'member' || row.access === 'staff' ? row.access : null,
    error: null,
  };
}

/** Remember which tenant the signed-in user has open. Refused for tenants they can't reach. */
export async function setActiveClientTenant(
  tenantId: string,
  supabase?: SupabaseClient,
): Promise<{ error: PostgrestError | null }> {
  const client = supabase ?? createClient();
  const { error } = await client.rpc('set_active_tenant', { p_tenant: tenantId });
  return { error };
}
