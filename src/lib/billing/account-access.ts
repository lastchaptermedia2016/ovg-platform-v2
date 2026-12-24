import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getTenantBySlug } from '@/core/tenant/db';
import { getUserFromRequest } from '@/lib/auth/server';

/**
 * Who may see and manage billing. Every member of a billing account sees its
 * plan; only the account's owner pays, changes plan, cancels or buys packs.
 */

export type BillingAccess =
  | { ok: true; accountId: string; userId: string; isOwner: boolean }
  | { ok: false; response: NextResponse };

function refuse(status: number, error: string): BillingAccess {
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
  if (!member.success) return refuse(403, 'You are not a member of this account');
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
