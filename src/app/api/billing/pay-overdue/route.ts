import { NextResponse, type NextRequest } from 'next/server';
import { startCheckout } from '@/lib/billing/payments';
import { ownerBillingAction, returnUrl } from '@/lib/billing/route-helpers';

/**
 * Pays an overdue plan at Paystack's checkout (any card). A paid suspended
 * plan goes live again at once, with a new billing cycle from that day.
 */
export async function POST(request: NextRequest) {
  return ownerBillingAction(request, async ({ accountId }) => {
    const { url } = await startCheckout({ accountId, kind: 'renewal', callbackUrl: returnUrl(request) });
    return NextResponse.json({ mode: 'redirect', url });
  });
}
