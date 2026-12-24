import { NextResponse, type NextRequest } from 'next/server';
import { billingAccessForPayment } from '@/lib/billing/account-access';
import { settlePayment } from '@/lib/billing/payments';
import { billingErrorResponse } from '@/lib/billing/route-helpers';

/**
 * The page Paystack returns to asks here how its payment went. The payment
 * is checked with Paystack, never taken from the address's query string.
 */
export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get('reference');
  const access = await billingAccessForPayment(request, reference);
  if (!access.ok) return access.response;
  try {
    const outcome = await settlePayment(reference ?? '');
    return NextResponse.json({ outcome }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return billingErrorResponse(request, err);
  }
}
