import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { BillingRefusal } from '@/lib/billing/payments';
import { ownerBillingAction } from '@/lib/billing/route-helpers';
import { normalizeCountry } from '@/lib/selfserve/countries';

/**
 * Corrects the account's billing country ({ country: 'ZA' }), which also sets
 * the currency it is billed in. The database allows it only until the account
 * has a plan, a saved card or any payment; after that it answers 409.
 */
export async function POST(request: NextRequest) {
  return ownerBillingAction(request, async ({ accountId, body }) => {
    const country = normalizeCountry(typeof body.country === 'string' ? body.country : null);
    if (!country) return NextResponse.json({ error: 'Choose your country' }, { status: 400 });

    const { data, error } = await supabaseAdmin.rpc('billing_set_country', {
      p_account: accountId,
      p_country: country,
    });
    if (error) {
      if (error.code === '55000') throw new BillingRefusal(error.message);
      if (error.code === '22023') return NextResponse.json({ error: 'Choose your country' }, { status: 400 });
      throw new Error(error.message);
    }
    return NextResponse.json(z.object({ country: z.string(), currency: z.string() }).parse(data));
  });
}
