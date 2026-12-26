import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * The countries card checkout is open in, from
 * platform_settings.billing_checkout_countries (["ZA"] for now), in the
 * order they are listed. The same list billing_checkout_allowed() checks.
 * Server only.
 */
export async function loadCheckoutCountries(): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('platform_settings')
    .select('value')
    .eq('key', 'billing_checkout_countries')
    .maybeSingle();
  if (error) throw new Error(`billing_checkout_countries could not be read: ${error.message}`);
  const parsed = z.object({ value: z.array(z.string()) }).safeParse(data);
  if (!parsed.success) throw new Error('platform_settings.billing_checkout_countries is not a list of country codes');
  return parsed.data.value.map((code) => code.trim().toUpperCase());
}
