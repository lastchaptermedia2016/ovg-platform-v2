import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { chargeSavedCard } from '@/lib/billing/payments';
import { ownerBillingAction } from '@/lib/billing/route-helpers';

/** Buys a top-up pack with the saved card. */
export async function POST(request: NextRequest) {
  return ownerBillingAction(request, async ({ accountId, body }) => {
    const pack = z.string().regex(/^[a-z][a-z0-9_]*$/).safeParse(body.pack);
    if (!pack.success) return NextResponse.json({ error: 'Choose a pack' }, { status: 400 });

    const outcome = await chargeSavedCard({ accountId, kind: 'pack', pack: pack.data });
    if (outcome === 'applied' || outcome === 'already_applied') {
      return NextResponse.json({ status: 'added' });
    }
    if (outcome === 'pending') return NextResponse.json({ status: 'processing' }, { status: 202 });
    return NextResponse.json(
      { error: 'Your card was declined, so the pack was not added. Update your card and try again.' },
      { status: 402 },
    );
  });
}
