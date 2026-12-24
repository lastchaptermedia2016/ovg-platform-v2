import { NextResponse, type NextRequest } from 'next/server';
import { billingAccessForTenant } from './account-access';
import { BillingRefusal } from './payments';

/**
 * Runs a billing action for the account owner: reads the JSON body, checks
 * that the signed-in user owns the billing account of body.tenantId, and
 * turns a refusal from the billing functions into a 409 with its message.
 */
export async function ownerBillingAction(
  request: NextRequest,
  action: (ctx: { accountId: string; body: Record<string, unknown> }) => Promise<NextResponse>,
): Promise<NextResponse> {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Expected a JSON object' }, { status: 400 });
    }
    body = Object.fromEntries(Object.entries(parsed));
  } catch {
    return NextResponse.json({ error: 'Expected a JSON object' }, { status: 400 });
  }

  const access = await billingAccessForTenant(request, body.tenantId, { owner: true });
  if (!access.ok) return access.response;

  try {
    return await action({ accountId: access.accountId, body });
  } catch (err) {
    return billingErrorResponse(request, err);
  }
}

export function billingErrorResponse(request: NextRequest, err: unknown): NextResponse {
  if (err instanceof BillingRefusal) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  console.error('[billing] request failed:', request.nextUrl.pathname, err instanceof Error ? err.message : err);
  return NextResponse.json({ error: 'Billing is unavailable right now. Please try again shortly.' }, { status: 503 });
}

/** Where Paystack sends the customer back after paying. */
export function returnUrl(request: NextRequest): string {
  return new URL('/client/billing/return', request.nextUrl.origin).toString();
}
