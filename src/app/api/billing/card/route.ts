import { NextResponse, type NextRequest } from 'next/server';
import { startCheckout } from '@/lib/billing/payments';
import { ownerBillingAction, returnUrl } from '@/lib/billing/route-helpers';

/**
 * Replaces the saved card: a small check charge at Paystack's checkout that
 * saves the new card and is refunded straight away.
 */
export async function POST(request: NextRequest) {
  return ownerBillingAction(request, async ({ accountId }) => {
    const { url } = await startCheckout({ accountId, kind: 'card_check', callbackUrl: returnUrl(request) });
    return NextResponse.json({ mode: 'redirect', url });
  });
}
