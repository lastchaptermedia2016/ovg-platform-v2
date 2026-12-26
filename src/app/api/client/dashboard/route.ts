/**
 * The client dashboard: usage against the plan, leads, where the widget runs
 * and the setup checklist, for a tenant the signed-in user may open.
 * Server-decided; read only.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getTenantBySlug } from '@/core/tenant/db';
import { getUserFromRequest } from '@/lib/auth/server';
import { userCanAccessTenant, tenantForbiddenResponse } from '@/lib/auth/tenant-access';
import { getTenantEntitlements } from '@/lib/billing/entitlements';
import { loadDashboardSummary } from '@/lib/client/dashboard-summary-loader';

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
    const summary = await loadDashboardSummary(
      { id: tenant.id, name: tenant.name ?? null },
      entitlements,
    );
    return NextResponse.json(summary, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[client/dashboard] could not be read:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Your dashboard is unavailable right now' }, { status: 503 });
  }
}
