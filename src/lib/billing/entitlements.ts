import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { BillingAccountStatus, PlanFeatures, UsageMetricKey } from '@/types/database';

/**
 * What an account may use and what it has used this period.
 *
 * The database decides (public.get_usage_state and the plans table): this
 * module only reads and shapes the answer. No plan is named here; a plan's
 * limits and features come from its row.
 *
 * Accounts that are not capped (reseller-managed, and tenants with no billing
 * account) get every feature and no limits, so nothing changes for them.
 */

export interface MetricUsage {
  /** Included this period; null when not capped. */
  included: number | null;
  used: number;
  creditRemaining: number;
  /** Allowance left plus credit; null when not capped. */
  remaining: number | null;
}

export interface Entitlements {
  /** null for a tenant without a billing account (a reseller demo tenant). */
  accountId: string | null;
  capped: boolean;
  status: BillingAccountStatus | null;
  planKey: string | null;
  planName: string | null;
  /** Plan limits; null when not capped or when the account has no plan yet. */
  limits: {
    maxWidgets: number;
    maxDomainsPerWidget: number;
  } | null;
  features: PlanFeatures;
  periodStart: string | null;
  periodEnd: string | null;
  usage: Record<UsageMetricKey, MetricUsage>;
}

export class EntitlementsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EntitlementsError';
  }
}

const ALL_FEATURES: PlanFeatures = {
  badge_off: true,
  live_inbox: true,
  white_label: true,
  workspace_switcher: true,
};

const NO_FEATURES: PlanFeatures = {
  badge_off: false,
  live_inbox: false,
  white_label: false,
  workspace_switcher: false,
};

const count = z.number().int().min(0);

const MetricSchema = z.object({
  included: count.nullable(),
  used: count,
  credit_remaining: count,
  remaining: count.nullable(),
});

export const UsageStateSchema = z.object({
  capped: z.boolean(),
  status: z.enum(['unpaid', 'active', 'past_due', 'suspended', 'ending', 'ended', 'managed']),
  plan_key: z.string().nullable(),
  period_start: z.string(),
  period_end: z.string(),
  metrics: z.object({
    conversation: MetricSchema,
    voice_second: MetricSchema,
  }),
});

export type UsageState = z.infer<typeof UsageStateSchema>;

const PlanRowSchema = z.object({
  key: z.string(),
  name: z.string(),
  max_widgets: count,
  max_domains_per_widget: count,
  features: z
    .object({
      badge_off: z.boolean().optional(),
      live_inbox: z.boolean().optional(),
      white_label: z.boolean().optional(),
      workspace_switcher: z.boolean().optional(),
    })
    .passthrough(),
});

type PlanRow = z.infer<typeof PlanRowSchema>;

function toMetric(metric: z.infer<typeof MetricSchema>): MetricUsage {
  return {
    included: metric.included,
    used: metric.used,
    creditRemaining: metric.credit_remaining,
    remaining: metric.remaining,
  };
}

/** Shapes the database answer; pure so it is tested without a database. */
export function buildEntitlements(accountId: string, state: UsageState, plan: PlanRow | null): Entitlements {
  const usage = {
    conversation: toMetric(state.metrics.conversation),
    voice_second: toMetric(state.metrics.voice_second),
  };
  if (!state.capped) {
    return {
      accountId,
      capped: false,
      status: state.status,
      planKey: state.plan_key,
      planName: plan?.name ?? null,
      limits: null,
      features: ALL_FEATURES,
      periodStart: state.period_start,
      periodEnd: state.period_end,
      usage,
    };
  }
  return {
    accountId,
    capped: true,
    status: state.status,
    planKey: state.plan_key,
    planName: plan?.name ?? null,
    limits: plan
      ? { maxWidgets: plan.max_widgets, maxDomainsPerWidget: plan.max_domains_per_widget }
      : null,
    features: plan
      ? {
          badge_off: plan.features.badge_off === true,
          live_inbox: plan.features.live_inbox === true,
          white_label: plan.features.white_label === true,
          workspace_switcher: plan.features.workspace_switcher === true,
        }
      : NO_FEATURES,
    periodStart: state.period_start,
    periodEnd: state.period_end,
    usage,
  };
}

/** Entitlements for a tenant that has no billing account: never capped. */
export function uncappedEntitlements(): Entitlements {
  const unmetered: MetricUsage = { included: null, used: 0, creditRemaining: 0, remaining: null };
  return {
    accountId: null,
    capped: false,
    status: null,
    planKey: null,
    planName: null,
    limits: null,
    features: ALL_FEATURES,
    periodStart: null,
    periodEnd: null,
    usage: { conversation: unmetered, voice_second: unmetered },
  };
}

/** Reads public.get_usage_state for an account. Server only. */
export async function getUsageState(accountId: string): Promise<UsageState> {
  const { data, error } = await supabaseAdmin.rpc('get_usage_state', { p_account: accountId });
  if (error) {
    throw new EntitlementsError(`get_usage_state failed for ${accountId}: ${error.message}`);
  }
  const parsed = UsageStateSchema.safeParse(data);
  if (!parsed.success) {
    throw new EntitlementsError(`get_usage_state returned an unexpected shape for ${accountId}`);
  }
  return parsed.data;
}

async function readPlan(planKey: string): Promise<PlanRow> {
  const { data, error } = await supabaseAdmin
    .from('plans')
    .select('key, name, max_widgets, max_domains_per_widget, features')
    .eq('key', planKey)
    .maybeSingle();
  if (error) {
    throw new EntitlementsError(`plan ${planKey} could not be read: ${error.message}`);
  }
  const parsed = PlanRowSchema.safeParse(data);
  if (!parsed.success) {
    throw new EntitlementsError(`plan ${planKey} does not exist or is malformed`);
  }
  return parsed.data;
}

/** Limits, features and current usage of a billing account. Server only. */
export async function getEntitlements(accountId: string): Promise<Entitlements> {
  const state = await getUsageState(accountId);
  const plan = state.plan_key ? await readPlan(state.plan_key) : null;
  return buildEntitlements(accountId, state, plan);
}

const TenantAccountSchema = z.object({ billing_account_id: z.string().nullable() });

/** The billing account of a tenant (its internal id), or null for a demo tenant. Server only. */
export async function getTenantAccountId(tenantId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('tenants')
    .select('billing_account_id')
    .eq('id', tenantId)
    .maybeSingle();
  if (error) {
    throw new EntitlementsError(`tenant ${tenantId} could not be read: ${error.message}`);
  }
  if (!data) {
    throw new EntitlementsError(`tenant ${tenantId} does not exist`);
  }
  const row = TenantAccountSchema.safeParse(data);
  if (!row.success) {
    throw new EntitlementsError(`tenant ${tenantId} has an unexpected billing_account_id`);
  }
  return row.data.billing_account_id;
}

/** Entitlements of the account a tenant (its internal id) belongs to. Server only. */
export async function getTenantEntitlements(tenantId: string): Promise<Entitlements> {
  const accountId = await getTenantAccountId(tenantId);
  return accountId ? getEntitlements(accountId) : uncappedEntitlements();
}

/** Whether the account a tenant (its internal id) belongs to includes a feature. Server only. */
export async function tenantHasFeature(tenantId: string, feature: keyof PlanFeatures): Promise<boolean> {
  const entitlements = await getTenantEntitlements(tenantId);
  return entitlements.features[feature];
}
