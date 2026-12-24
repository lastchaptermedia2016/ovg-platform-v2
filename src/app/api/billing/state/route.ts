import { NextResponse, type NextRequest } from 'next/server';
import { billingAccessForTenant } from '@/lib/billing/account-access';
import { getBillingState } from '@/lib/billing/state';
import { billingErrorResponse } from '@/lib/billing/route-helpers';

/** The plan card's data for the tenant the console is open on. */
export async function GET(request: NextRequest) {
  const access = await billingAccessForTenant(request, request.nextUrl.searchParams.get('tenantId'), {
    owner: false,
  });
  if (!access.ok) return access.response;
  try {
    const state = await getBillingState(access.accountId);
    return NextResponse.json({ ...state, isOwner: access.isOwner }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return billingErrorResponse(request, err);
  }
}
