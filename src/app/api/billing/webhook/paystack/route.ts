import { after, NextResponse, type NextRequest } from 'next/server';
import { parsePaystackEvent, verifyPaystackSignature } from '@/lib/billing/paystack';
import { processBillingEvent, recordPaystackEvent } from '@/lib/billing/events';

/**
 * Paystack's webhook. The signature is checked against the raw body, the
 * event is stored once (a repeated delivery is acknowledged and ignored), and
 * it is handled after the response, because Paystack expects a quick 200.
 * Nothing in the event is trusted: handling it means checking the payment
 * with Paystack's API first (see settlePayment).
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();

  const check = verifyPaystackSignature({
    rawBody,
    signatureHeader: request.headers.get('paystack-signature'),
    legacyHeader: request.headers.get('x-paystack-signature'),
    signingSecret: process.env.PAYSTACK_WEBHOOK_SECRET?.trim() || null,
    secretKey: process.env.PAYSTACK_SECRET_KEY?.trim() || null,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (!check.ok) {
    console.warn('[billing/webhook] refused:', check.reason);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const event = parsePaystackEvent(rawBody);
  if (!event) return NextResponse.json({ error: 'Unreadable event' }, { status: 400 });

  let stored: { id: string } | null;
  try {
    stored = await recordPaystackEvent(event);
  } catch (err) {
    // Not stored: answer with an error so Paystack sends it again.
    console.error('[billing/webhook] event not stored:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Try again' }, { status: 503 });
  }

  if (stored) {
    const id = stored.id;
    after(async () => {
      try {
        await processBillingEvent(id);
      } catch (err) {
        console.error('[billing/webhook] event not handled; the daily job retries it:', id,
          err instanceof Error ? err.message : err);
      }
    });
  }
  return NextResponse.json({ received: true });
}
