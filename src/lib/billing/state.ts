import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * What the console's plan card shows: the account's status, plan and billing
 * cycle, its saved card, and the plans and packs it can buy, all read from
 * the database (prices included), never from the app's own constants.
 */

const AccountSchema = z.object({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  country_code: z.string().nullable(),
  currency: z.string().nullable(),
  plan_key: z.string().nullable(),
  card_brand: z.string().nullable(),
  card_last4: z.string().nullable(),
  card_exp: z.string().nullable(),
  provider_auth_code: z.string().nullable(),
});

const SubscriptionSchema = z.object({
  plan_key: z.string(),
  amount_minor: z.coerce.number(),
  currency: z.string(),
  current_period_start: z.string(),
  current_period_end: z.string(),
  cancel_at_period_end: z.boolean(),
  scheduled_plan_key: z.string().nullable(),
  grace_until: z.string().nullable(),
  next_retry_at: z.string().nullable(),
  suspended_at: z.string().nullable(),
  ended_at: z.string().nullable(),
});

const PlanSchema = z.object({
  key: z.string(),
  name: z.string(),
  sort_order: z.number(),
  conversations_included: z.coerce.number(),
  voice_seconds_included: z.coerce.number(),
  max_widgets: z.number(),
  max_domains_per_widget: z.number(),
  features: z.record(z.string(), z.unknown()),
  plan_prices: z.array(z.object({ currency: z.string(), amount_minor: z.coerce.number(), is_active: z.boolean() })),
});

const PackSchema = z.object({
  key: z.string(),
  name: z.string(),
  metric: z.string(),
  quantity: z.coerce.number(),
  validity_days: z.number(),
  sort_order: z.number(),
  billing_pack_prices: z.array(z.object({ currency: z.string(), amount_minor: z.coerce.number(), is_active: z.boolean() })),
});

export interface BillingState {
  status: string;
  managed: boolean;
  currency: string | null;
  /** The billing country (ISO code) the customer chose at onboarding. */
  countryCode: string | null;
  /** True until the account has a plan, a saved card or any payment. */
  countryEditable: boolean;
  checkoutAllowed: boolean;
  planKey: string | null;
  card: { brand: string | null; last4: string | null; exp: string | null; saved: boolean };
  subscription: z.infer<typeof SubscriptionSchema> | null;
  /** When a suspended plan ends for good if it stays unpaid. */
  suspendedEndsAt: string | null;
  plans: {
    key: string;
    name: string;
    amountMinor: number | null;
    conversations: number;
    voiceMinutes: number;
    widgets: number;
    websitesPerWidget: number;
    features: Record<string, unknown>;
  }[];
  packs: { key: string; name: string; amountMinor: number | null; validityDays: number }[];
}

export async function getBillingState(accountId: string): Promise<BillingState> {
  const [accountRes, subRes, plansRes, packsRes] = await Promise.all([
    supabaseAdmin
      .from('billing_accounts')
      .select('id, kind, status, country_code, currency, plan_key, card_brand, card_last4, card_exp, provider_auth_code')
      .eq('id', accountId)
      .maybeSingle(),
    supabaseAdmin
      .from('billing_subscriptions')
      .select('plan_key, amount_minor, currency, current_period_start, current_period_end, cancel_at_period_end, scheduled_plan_key, grace_until, next_retry_at, suspended_at, ended_at')
      .eq('account_id', accountId)
      .maybeSingle(),
    supabaseAdmin
      .from('plans')
      .select('key, name, sort_order, conversations_included, voice_seconds_included, max_widgets, max_domains_per_widget, features, plan_prices(currency, amount_minor, is_active)')
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),
    supabaseAdmin
      .from('billing_packs')
      .select('key, name, metric, quantity, validity_days, sort_order, billing_pack_prices(currency, amount_minor, is_active)')
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),
  ]);
  for (const res of [accountRes, subRes, plansRes, packsRes]) {
    if (res.error) throw new Error(`billing state could not be read: ${res.error.message}`);
  }

  const account = AccountSchema.parse(accountRes.data);
  const subscription = subRes.data ? SubscriptionSchema.parse(subRes.data) : null;
  const currency = account.currency;

  const [allowedRes, editableRes] = await Promise.all([
    supabaseAdmin.rpc('billing_checkout_allowed', { p_country: account.country_code }),
    supabaseAdmin.rpc('billing_country_editable', { p_account: account.id }),
  ]);
  if (allowedRes.error) throw new Error(`checkout countries could not be read: ${allowedRes.error.message}`);
  if (editableRes.error) throw new Error(`billing country rule could not be read: ${editableRes.error.message}`);
  const allowed: unknown = allowedRes.data;

  let suspendedEndsAt: string | null = null;
  if (subscription?.suspended_at && !subscription.ended_at) {
    const { data: days, error: daysError } = await supabaseAdmin.rpc('platform_setting_int', {
      p_key: 'billing_suspend_days',
    });
    const parsed = z.number().int().positive().safeParse(days);
    if (daysError || !parsed.success) throw new Error('billing_suspend_days could not be read');
    suspendedEndsAt = new Date(new Date(subscription.suspended_at).getTime() + parsed.data * 86_400_000).toISOString();
  }

  const priceIn = (prices: { currency: string; amount_minor: number; is_active: boolean }[]) =>
    prices.find((p) => p.is_active && p.currency === currency)?.amount_minor ?? null;

  return {
    status: account.status,
    managed: account.kind !== 'direct' || account.status === 'managed',
    currency,
    countryCode: account.country_code,
    countryEditable: editableRes.data === true,
    checkoutAllowed: allowed === true,
    planKey: account.plan_key,
    card: {
      brand: account.card_brand,
      last4: account.card_last4,
      exp: account.card_exp,
      saved: account.provider_auth_code !== null,
    },
    subscription,
    suspendedEndsAt,
    plans: z.array(PlanSchema).parse(plansRes.data ?? []).map((p) => ({
      key: p.key,
      name: p.name,
      amountMinor: priceIn(p.plan_prices),
      conversations: p.conversations_included,
      voiceMinutes: Math.round(p.voice_seconds_included / 60),
      widgets: p.max_widgets,
      websitesPerWidget: p.max_domains_per_widget,
      features: p.features,
    })),
    packs: z.array(PackSchema).parse(packsRes.data ?? []).map((p) => ({
      key: p.key,
      name: p.name,
      amountMinor: priceIn(p.billing_pack_prices),
      validityDays: p.validity_days,
    })),
  };
}
