import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { startCheckout } from '@/lib/billing/payments';
import { ownerBillingAction, returnUrl } from '@/lib/billing/route-helpers';

/**
 * Subscribes to a plan: sends the owner to Paystack's checkout. Accounts
 * billed outside the checkout countries (South Africa for now) get
 * { mode: 'waitlist' } until international billing is added.
 */
export async function POST(request: NextRequest) {
  return ownerBillingAction(request, async ({ accountId, body }) => {
    const plan = z.string().regex(/^[a-z][a-z0-9_]*$/).safeParse(body.plan);
    if (!plan.success) return NextResponse.json({ error: 'Choose a plan' }, { status: 400 });

    const { data: account, error } = await supabaseAdmin
      .from('billing_accounts')
      .select('country_code')
      .eq('id', accountId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const country = z.object({ country_code: z.string().nullable() }).parse(account).country_code;

    const { data: allowed, error: allowedError } = await supabaseAdmin.rpc('billing_checkout_allowed', {
      p_country: country,
    });
    if (allowedError) throw new Error(allowedError.message);
    if (allowed !== true) return NextResponse.json({ mode: 'waitlist' });

    const { url } = await startCheckout({
      accountId,
      kind: 'subscribe',
      plan: plan.data,
      callbackUrl: returnUrl(request),
    });
    return NextResponse.json({ mode: 'redirect', url });
  });
}
