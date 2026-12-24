import { NextResponse, type NextRequest } from 'next/server';
import { billingViewForTenant } from '@/lib/billing/account-access';
import { getBillingState, type BillingState } from '@/lib/billing/state';
import { billingErrorResponse } from '@/lib/billing/route-helpers';

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * The plan card's data for the tenant the console is open on.
 *
 * - A managed account (a reseller's client) and a tenant with no billing
 *   account yet answer { view: 'managed' }: the reseller looks after the
 *   plan, and the card names the reseller.
 * - Otherwise { view: 'plan' } with the account's plan state. Members see it
 *   all (only the owner acts on it); reseller staff see it read-only, without
 *   the client's card details.
 */
export async function GET(request: NextRequest) {
  const access = await billingViewForTenant(request, request.nextUrl.searchParams.get('tenantId'));
  if (!access.ok) return access.response;
  const viewer = { viewer: access.viewer, providerName: access.providerName };

  if (!access.accountId) {
    return NextResponse.json({ view: 'managed', ...viewer }, { headers: NO_STORE });
  }

  try {
    const state = await getBillingState(access.accountId);
    if (state.managed) {
      return NextResponse.json({ view: 'managed', ...viewer }, { headers: NO_STORE });
    }
    const shown: BillingState =
      access.viewer === 'member'
        ? state
        : { ...state, card: { brand: null, last4: null, exp: null, saved: false } };
    return NextResponse.json({ view: 'plan', ...viewer, ...shown, isOwner: access.isOwner }, { headers: NO_STORE });
  } catch (err) {
    return billingErrorResponse(request, err);
  }
}
