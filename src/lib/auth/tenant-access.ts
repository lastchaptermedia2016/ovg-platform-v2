import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Server-side tenant access checks.
 *
 * Routes that read or write with the service role (supabaseAdmin) bypass RLS,
 * so they must ask the same question the database policies ask. These helpers
 * call the database functions behind those policies, so there is one rule for
 * who may reach a tenant:
 *   - a member of the tenant's billing account (the client), or
 *   - staff (admin, manager, viewer) of the tenant's reseller.
 *
 * Both functions fail closed: any error means "no access".
 */

async function callAccessCheck(fn: string, args: Record<string, string>): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin.rpc(fn, args);
    if (error) {
      console.error(`[tenant-access] ${fn} failed:`, error.message);
      return false;
    }
    return data === true;
  } catch (err) {
    console.error(`[tenant-access] ${fn} threw:`, err instanceof Error ? err.message : err);
    return false;
  }
}

export async function userCanAccessTenant(userId: string, tenantId: string): Promise<boolean> {
  if (!userId || !tenantId) return false;
  return callAccessCheck('user_can_access_tenant', { p_user: userId, p_tenant: tenantId });
}

export async function userIsResellerStaff(userId: string, resellerId: string): Promise<boolean> {
  if (!userId || !resellerId) return false;
  return callAccessCheck('user_is_reseller_staff', { p_user: userId, p_reseller: resellerId });
}

/** 403 response used when a signed-in user asks for a tenant that isn't theirs. */
export function tenantForbiddenResponse(): NextResponse {
  return NextResponse.json({ error: 'You do not have access to this tenant' }, { status: 403 });
}
