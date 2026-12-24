import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { BillingRefusal, chargeSavedCard } from '@/lib/billing/payments';
import { ownerBillingAction } from '@/lib/billing/route-helpers';

const ChangeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('charge'), amount_minor: z.number(), currency: z.string() }),
  z.object({ action: z.literal('switched') }),
  z.object({ action: z.literal('scheduled'), effective_at: z.string() }),
  z.object({ action: z.literal('unchanged') }),
]);

/**
 * Changes plan. A dearer plan starts now and the saved card pays the
 * difference for the rest of the cycle; a cheaper plan starts at renewal.
 */
export async function POST(request: NextRequest) {
  return ownerBillingAction(request, async ({ accountId, body }) => {
    const plan = z.string().regex(/^[a-z][a-z0-9_]*$/).safeParse(body.plan);
    if (!plan.success) return NextResponse.json({ error: 'Choose a plan' }, { status: 400 });

    const { data, error } = await supabaseAdmin.rpc('billing_change_plan', {
      p_account: accountId,
      p_plan: plan.data,
    });
    if (error) {
      if (error.code === '55000' || error.code === '22023' || error.code === 'P0002') {
        throw new BillingRefusal(error.message);
      }
      throw new Error(error.message);
    }
    const change = ChangeSchema.parse(data);
    if (change.action !== 'charge') return NextResponse.json(change);

    const outcome = await chargeSavedCard({ accountId, kind: 'upgrade', plan: plan.data });
    if (outcome === 'applied' || outcome === 'already_applied') {
      return NextResponse.json({ action: 'upgraded', amount_minor: change.amount_minor, currency: change.currency });
    }
    if (outcome === 'pending') {
      return NextResponse.json({ action: 'processing' }, { status: 202 });
    }
    return NextResponse.json(
      { error: 'Your card was declined, so the plan did not change. Update your card and try again.' },
      { status: 402 },
    );
  });
}
