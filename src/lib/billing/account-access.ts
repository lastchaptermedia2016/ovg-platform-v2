import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getTenantBySlug } from '@/core/tenant/db';
import { getUserFromRequest } from '@/lib/auth/server';
import { userCanAccessTenant } from '@/lib/auth/tenant-access';
import { TENANT_PROVIDER_EMBED, providerBrandFromRow } from '@/lib/branding/provider-brand';

/**
 * Who may see and manage billing. Every member of a billing account sees its
 * plan; only the account's owner pays, changes plan, cancels or buys packs.
 */

export type BillingAccess =
  | { ok: true; accountId: string; userId: string; isOwner: boolean }
  | { ok: false; response: NextResponse };

type Refusal = { ok: false; response: NextResponse };

function refuse(status: number, error: string): Refusal {
  return { ok: false, response: NextResponse.json({ error }, { status }) };
}

const MemberSchema = z.object({ role: z.string() });

async function membership(accountId: string, userId: string): Promise<BillingAccess> {
  const { data, error } = await supabaseAdmin
    .from('account_members')
    .select('role')
    .eq('account_id', accountId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) return refuse(503, 'Billing is unavailable right now');
  const member = MemberSchema.safeParse(data);
  if (!member.success) return refuse(403, 'Only members of this account can manage its plan');
  return { ok: true, accountId, userId, isOwner: member.data.role === 'owner' };
}

function ownerOnly(access: BillingAccess, required: boolean): BillingAccess {
  if (access.ok && required && !access.isOwner) {
    return refuse(403, "Only the account's owner can manage its plan");
  }
  return access;
}

/** Access through a tenant (widget) the console is open on. */
export async function billingAccessForTenant(
  request: NextRequest,
  tenantRef: unknown,
  { owner }: { owner: boolean },
): Promise<BillingAccess> {
  const { user } = await getUserFromRequest(request);
  if (!user) return refuse(401, 'Sign in to manage your plan');

  const ref = z.string().trim().min(1).max(200).safeParse(tenantRef);
  if (!ref.success) return refuse(400, 'Missing tenantId');

  const tenant = await getTenantBySlug(ref.data, supabaseAdmin);
  if (!tenant) return refuse(404, 'Unknown tenant');

  const { data, error } = await supabaseAdmin
    .from('tenants')
    .select('billing_account_id')
    .eq('id', tenant.id)
    .maybeSingle();
  const row = z.object({ billing_account_id: z.string() }).safeParse(data);
  if (error || !row.success) return refuse(404, 'This widget has no billing account');

  return ownerOnly(await membership(row.data.billing_account_id, user.id), owner);
}

/** Access through a payment reference (the page Paystack returns to). */
export async function billingAccessForPayment(request: NextRequest, reference: unknown): Promise<BillingAccess> {
  const { user } = await getUserFromRequest(request);
  if (!user) return refuse(401, 'Sign in to see your payment');

  const ref = z.string().trim().min(1).max(100).safeParse(reference);
  if (!ref.success) return refuse(400, 'Missing reference');

  const { data, error } = await supabaseAdmin
    .from('billing_payments')
    .select('account_id')
    .eq('provider', 'paystack')
    .eq('reference', ref.data)
    .maybeSingle();
  const row = z.object({ account_id: z.string() }).safeParse(data);
  if (error || !row.success) return refuse(404, 'Unknown payment');

  return membership(row.data.account_id, user.id);
}

/**
 * Who is looking at a tenant's plan card, and through which account.
 *
 * - viewer 'member': a member of the tenant's billing account (the client).
 * - viewer 'staff': reseller staff (or anyone else the database lets reach the
 *   tenant, public.user_can_access_tenant) who is not a member. Staff see the
 *   plan but never act on it.
 *
 * accountId is null for a tenant with no billing account yet; providerName is
 * the name of the reseller the tenant buys from (resellers.name), or null.
 */
export type BillingView =
  | {
      ok: true;
      accountId: string | null;
      viewer: 'member' | 'staff';
      isOwner: boolean;
      providerName: string | null;
    }
  | Refusal;

const TenantBillingRowSchema = z.object({
  billing_account_id: z.string().nullable(),
  provider: z.unknown().optional(),
});

export async function billingViewForTenant(request: NextRequest, tenantRef: unknown): Promise<BillingView> {
  const { user } = await getUserFromRequest(request);
  if (!user) return refuse(401, 'Sign in to see your plan');

  const ref = z.string().trim().min(1).max(200).safeParse(tenantRef);
  if (!ref.success) return refuse(400, 'Missing tenantId');

  const tenant = await getTenantBySlug(ref.data, supabaseAdmin);
  if (!tenant) return refuse(404, 'Unknown tenant');

  const { data, error } = await supabaseAdmin
    .from('tenants')
    .select(`billing_account_id, ${TENANT_PROVIDER_EMBED}`)
    .eq('id', tenant.id)
    .maybeSingle();
  if (error) return refuse(503, 'Billing is unavailable right now');
  const row = TenantBillingRowSchema.safeParse(data);
  if (!row.success) return refuse(404, 'Unknown tenant');

  const accountId = row.data.billing_account_id;
  const providerName = providerBrandFromRow(row.data.provider)?.name ?? null;

  if (accountId) {
    const access = await membership(accountId, user.id);
    if (access.ok) {
      return { ok: true, accountId, viewer: 'member', isOwner: access.isOwner, providerName };
    }
    if (access.response.status !== 403) return { ok: false, response: access.response };
  }

  if (!(await userCanAccessTenant(user.id, tenant.id))) {
    return refuse(403, 'You do not have access to this tenant');
  }
  return { ok: true, accountId, viewer: 'staff', isOwner: false, providerName };
}
