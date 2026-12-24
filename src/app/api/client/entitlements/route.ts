/**
 * What the signed-in user's tenant may use and has used this period: the
 * client console reads it to show or hide plan features (the live inbox
 * takeover today, the usage page later). Server-decided; read only.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getTenantBySlug } from '@/core/tenant/db';
import { getUserFromRequest } from '@/lib/auth/server';
import { userCanAccessTenant, tenantForbiddenResponse } from '@/lib/auth/tenant-access';
import { getTenantEntitlements } from '@/lib/billing/entitlements';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { user } = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized session' }, { status: 401 });
  }

  const tenantId = request.nextUrl.searchParams.get('tenantId');
  if (!tenantId) {
    return NextResponse.json({ error: 'Missing tenantId' }, { status: 400 });
  }

  const tenant = await getTenantBySlug(tenantId, supabaseAdmin);
  if (!tenant) {
    return NextResponse.json({ error: 'Unknown tenant' }, { status: 404 });
  }
  if (!(await userCanAccessTenant(user.id, tenant.id))) {
    return tenantForbiddenResponse();
  }

  try {
    const entitlements = await getTenantEntitlements(tenant.id);
    return NextResponse.json({
      capped: entitlements.capped,
      status: entitlements.status,
      planName: entitlements.planName,
      features: entitlements.features,
      limits: entitlements.limits,
      periodEnd: entitlements.periodEnd,
      usage: entitlements.usage,
    });
  } catch (err) {
    console.error('[client/entitlements] could not be read:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Plan details are unavailable right now' }, { status: 503 });
  }
}
