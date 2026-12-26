// ──────────────────────────────────────────────
// Self-serve voice widget plans: the catalogue sold on the public homepage.
//
// Prices are held in minor units (cents), matching how billing and the email
// templates hold money. Allowances are the monthly amounts each plan includes;
// usage caps and checkout (later phases) are expected to read them from here.
//
// This is separate from config/pricing.ts, which models reseller wholesale
// tiers for managed tenants.
// ──────────────────────────────────────────────

export const PLAN_CURRENCIES = ['ZAR', 'USD'] as const;
export type PlanCurrency = (typeof PLAN_CURRENCIES)[number];

/** Locale each currency is shown in. */
export const CURRENCY_LOCALE: Record<PlanCurrency, string> = {
  ZAR: 'en-ZA',
  USD: 'en-US',
};

/** The currency card checkout is open in today. Others show a waitlist note. */
export const CHECKOUT_CURRENCY: PlanCurrency = 'ZAR';

export type WidgetPlanId = 'starter' | 'growth' | 'pro' | 'agency';

export interface WidgetPlanAllowances {
  conversations: number;
  voiceMinutes: number;
  /** Websites one widget may run on. */
  websitesPerWidget: number;
  /** Widgets included (more than one only on agency plans, one per client). */
  widgets: number;
}

export interface WidgetPlan {
  id: WidgetPlanId;
  name: string;
  /** Who the plan is for, in a few words. */
  audience: string;
  monthlyPriceMinor: Record<PlanCurrency, number>;
  allowances: WidgetPlanAllowances;
  /** Features beyond the allowances, in plain words. */
  features: readonly string[];
}

export const WIDGET_PLANS: readonly WidgetPlan[] = [
  {
    id: 'starter',
    name: 'Starter',
    audience: 'One website getting started',
    monthlyPriceMinor: { ZAR: 49900, USD: 2900 },
    allowances: { conversations: 500, voiceMinutes: 100, websitesPerWidget: 1, widgets: 1 },
    features: [],
  },
  {
    id: 'growth',
    name: 'Growth',
    audience: 'A busy site that needs a person on hand',
    monthlyPriceMinor: { ZAR: 129900, USD: 6900 },
    allowances: { conversations: 2000, voiceMinutes: 400, websitesPerWidget: 2, widgets: 1 },
    features: ['Take over live chats yourself', 'No "powered by" badge'],
  },
  {
    id: 'pro',
    name: 'Pro',
    audience: 'Several sites under your own brand',
    monthlyPriceMinor: { ZAR: 299900, USD: 15900 },
    allowances: { conversations: 6000, voiceMinutes: 1200, websitesPerWidget: 5, widgets: 1 },
    features: ['Everything in Growth', 'Fully white-labelled'],
  },
  {
    id: 'agency',
    name: 'Agency',
    audience: 'Agencies running widgets for clients',
    monthlyPriceMinor: { ZAR: 699900, USD: 37900 },
    allowances: { conversations: 15000, voiceMinutes: 3000, websitesPerWidget: 2, widgets: 10 },
    features: ['Everything in Pro', 'Your own branded client console'],
  },
];

/** Number of decimal places the currency uses (2 for ZAR and USD). */
function minorDigits(currency: PlanCurrency): number {
  return (
    new Intl.NumberFormat(CURRENCY_LOCALE[currency], { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/**
 * Formats a plan price for display, dropping cents when the price is whole,
 * so 49900 ZAR reads "R 499" and 2900 USD reads "$29".
 */
export function formatPlanPrice(amountMinor: number, currency: PlanCurrency): string {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new RangeError(`amountMinor must be a non-negative whole number, got ${amountMinor}`);
  }
  const digits = minorDigits(currency);
  const amount = amountMinor / 10 ** digits;
  const whole = Number.isInteger(amount);
  return new Intl.NumberFormat(CURRENCY_LOCALE[currency], {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : digits,
    maximumFractionDigits: whole ? 0 : digits,
  }).format(amount);
}

/**
 * Formats a whole count for plan copy in the checkout currency's locale, so
 * counts and prices group digits the same way (15000 reads "15 000" in en-ZA).
 */
export function formatPlanCount(value: number): string {
  return new Intl.NumberFormat(CURRENCY_LOCALE[CHECKOUT_CURRENCY], { maximumFractionDigits: 0 }).format(value);
}

/**
 * How a plan's widget and website allowance reads on a plan card, in one
 * line. Customers see a widget as their assistant, and websitesPerWidget is
 * a ceiling, so a plan reads "1 assistant on up to 2 websites" rather than
 * listing widgets and websites as two separate numbers. More than one widget
 * is only sold to agencies, one per client, so a multi-widget plan says so.
 */
export function assistantsAndWebsitesLine(
  allowances: Pick<WidgetPlanAllowances, 'widgets' | 'websitesPerWidget'>,
): string {
  const { widgets, websitesPerWidget } = allowances;
  for (const [name, value] of [
    ['widgets', widgets],
    ['websitesPerWidget', websitesPerWidget],
  ] as const) {
    if (!Number.isInteger(value) || value < 1) {
      throw new RangeError(`${name} must be a whole number of at least 1, got ${value}`);
    }
  }
  const websites =
    websitesPerWidget === 1 ? '1 website' : `up to ${formatPlanCount(websitesPerWidget)} websites`;
  return widgets === 1
    ? `1 assistant on ${websites}`
    : `${formatPlanCount(widgets)} assistants (one per client), each on ${websites}`;
}

/**
 * Shown under the plan cards wherever plans are listed: usage is metered per
 * conversation (each billed once, see metered_conversations), not per message.
 */
export const PLAN_USAGE_NOTE = 'We count conversations, not messages.';

/** The lowest monthly price in a currency, for "from ..." copy. */
export function lowestMonthlyPrice(currency: PlanCurrency, plans: readonly WidgetPlan[] = WIDGET_PLANS): number {
  if (plans.length === 0) throw new RangeError('No widget plans are defined.');
  return Math.min(...plans.map((plan) => plan.monthlyPriceMinor[currency]));
}
