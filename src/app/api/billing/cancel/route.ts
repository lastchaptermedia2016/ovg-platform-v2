import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { BillingRefusal } from '@/lib/billing/payments';
import { ownerBillingAction } from '@/lib/billing/route-helpers';

/** Cancels at the end of the paid period ({ cancel: true }) or undoes that. */
export async function POST(request: NextRequest) {
  return ownerBillingAction(request, async ({ accountId, body }) => {
    const cancel = z.boolean().safeParse(body.cancel);
    if (!cancel.success) return NextResponse.json({ error: 'Missing cancel' }, { status: 400 });

    const { data, error } = await supabaseAdmin.rpc('billing_set_cancel', {
      p_account: accountId,
      p_cancel: cancel.data,
    });
    if (error) {
      if (error.code === '55000') throw new BillingRefusal(error.message);
      throw new Error(error.message);
    }
    return NextResponse.json(z.object({ status: z.string(), ends_at: z.string().optional() }).parse(data));
  });
}
