import { z } from "zod";

/**
 * A `tenants` row as Postgres returns it from `select *`.
 *
 * Every column the table lets be NULL is accepted as null here, because a row
 * inserted with only the required columns comes back with null in each
 * nullable column that has no default. Where the column has a default, a null
 * (or missing) value reads as that default, so callers always get a value.
 * A row that fails this parse is reported as an unknown tenant, so this schema
 * must never be stricter than the table itself.
 */
export const TenantSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string(),
  reseller_id: z.string().uuid().nullish(),
  name: z.string(),
  branding_colors: z
    .preprocess(
      (val) => {
        if (typeof val === "string") {
          try {
            return JSON.parse(val);
          } catch {
            return {};
          }
        }
        return val || {};
      },
      z.record(z.any()).optional().default({})
    ),
  custom_assets: z
    .object({
      header_url: z.string().nullable().optional(),
      footer_url: z.string().nullable().optional(),
    })
    .nullish()
    .transform((v) => v ?? undefined),
  /** Column default is true. */
  show_ovg_branding: z.boolean().nullish().transform((v) => v ?? true),
  pricing_tier_key: z.string().nullish(),
  voice_id: z.string().nullable(),
  preferred_voice: z.string().default("hannah"),
  system_prompt: z.string().nullable(),
  /** Column default is true. */
  is_active: z.boolean().nullish().transform((v) => v ?? true),
  /** The billing account that owns this tenant (account_members link clients to it). */
  billing_account_id: z.string().uuid().nullish(),
  /** Website domains allowed to load this tenant's widget. */
  allowed_domains: z.array(z.string()).optional(),
  created_at: z.string().nullish().transform((v) => v ?? undefined),
  updated_at: z.string().nullish().transform((v) => v ?? undefined),
});

export type Tenant = z.infer<typeof TenantSchema>;

/**
 * ResellerRecord — Centralized type for reseller records from live database schema.
 * ⚠️ Aligned with live DB schema per PROJECT_STATUS.md audit (2026-07-20).
 * 
 * Live schema uses JSONB for branding state:
 * - branding_colors: { primary, secondary }
 * - branding: { primary, logo_url, secondary }
 * - branding_assets: flexible object (typically { header_url, footer_url })
 * - settings, metadata, pricing_tiers: flexible JSON containers
 * 
 * Note: Legacy scalar columns (branding_color, accent_color, branding_bag, version_stamp)
 * are ABSENT in live DB and should NOT be referenced.
 */
export interface ResellerRecord {
  id: string; // UUID PK
  tenant_id: string; // UUID, default gen_random_uuid()
  name: string; // TEXT NOT NULL
  slug: string; // TEXT NOT NULL UNIQUE (lowercase alphanumeric)
  owner_email: string; // TEXT UNIQUE (standardized per 20240618 migration)
  is_active: boolean | null; // BOOLEAN NULL, default true
  status?: string | null; // TEXT NULL, default 'active'
  logo_url?: string | null; // TEXT NULL
  branding_colors?: Record<string, unknown> | null; // JSONB NULL: { primary?, secondary? }
  branding?: Record<string, unknown> | null; // JSONB NULL: { primary?, logo_url?, secondary? }
  branding_assets?: Record<string, unknown> | null; // JSONB NULL: flexible structure
  settings?: Record<string, unknown> | null; // JSONB NULL: flexible structure
  metadata?: Record<string, unknown> | null; // JSONB NULL: flexible structure
  pricing_tiers?: Record<string, unknown> | null; // JSONB NULL: flexible structure
  stripe_account_id?: string | null; // TEXT NULL
  stripe_connect_id?: string | null; // TEXT NULL
  stripe_onboarding_complete?: boolean | null; // BOOLEAN NULL, default false
  created_at?: string | null; // TIMESTAMPTZ NULL
  updated_at?: string | null; // TIMESTAMPTZ NULL
}

/** Roles allowed in user_resellers. That table holds reseller staff only. */
export type ResellerStaffRole = 'admin' | 'manager' | 'viewer';

/** Who pays for a tenant: the client directly, or their reseller. */
export type BillingAccountKind = 'direct' | 'reseller_managed';

export type BillingAccountStatus =
  | 'unpaid'
  | 'active'
  | 'past_due'
  | 'suspended'
  | 'ending'
  | 'ended'
  | 'managed';

/**
 * billing_accounts row as signed-in users may read it. The payment provider
 * fields (provider, provider_customer_id, provider_auth_code) are server-only
 * and not selectable from the browser.
 */
export interface BillingAccountRecord {
  id: string;
  kind: BillingAccountKind;
  name: string;
  owner_user_id: string | null;
  billing_email: string | null;
  country_code: string | null;
  currency: string | null;
  status: BillingAccountStatus;
  /** The plan the account is on (plans.key); null until it has one. */
  plan_key: string | null;
  /** The saved card, as shown to the customer (never its authorization). */
  card_brand: string | null;
  card_last4: string | null;
  /** MM/YY */
  card_exp: string | null;
  created_at: string;
  updated_at: string;
}

/** What a plan switches on, read from plans.features. */
export interface PlanFeatures {
  /** The widget hides its "powered by" credit. */
  badge_off: boolean;
  /** The team can take over live chats from the inbox. */
  live_inbox: boolean;
  white_label: boolean;
  workspace_switcher: boolean;
}

/** plans row: a widget plan's limits and features. */
export interface PlanRecord {
  key: string;
  name: string;
  sort_order: number;
  conversations_included: number;
  voice_seconds_included: number;
  max_widgets: number;
  max_domains_per_widget: number;
  allowance_shared: boolean;
  features: PlanFeatures;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type PlanCurrency = 'ZAR' | 'USD';

/** plan_prices row as the browser may read it (no provider fields). */
export interface PlanPriceRecord {
  id: string;
  plan_key: string;
  currency: PlanCurrency;
  billing_interval: 'month';
  amount_minor: number;
  is_active: boolean;
}

/** billing_subscriptions row: an account's paid plan and billing cycle (server only). */
export interface BillingSubscriptionRecord {
  account_id: string;
  generation: number;
  plan_key: string;
  currency: PlanCurrency;
  amount_minor: number;
  period_anchor: string;
  current_period_start: string;
  current_period_end: string;
  cancel_at_period_end: boolean;
  scheduled_plan_key: string | null;
  past_due_since: string | null;
  grace_until: string | null;
  retry_count: number;
  next_retry_at: string | null;
  suspended_at: string | null;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export type BillingPaymentKind = 'subscribe' | 'renewal' | 'upgrade' | 'pack' | 'card_check';
export type BillingPaymentChannel = 'checkout' | 'saved_card';
export type BillingPaymentStatus = 'pending' | 'success' | 'failed' | 'abandoned' | 'duplicate';

/** billing_payments row (server only). */
export interface BillingPaymentRecord {
  id: string;
  account_id: string;
  provider: string;
  reference: string;
  kind: BillingPaymentKind;
  channel: BillingPaymentChannel;
  purpose: string;
  status: BillingPaymentStatus;
  amount_minor: number;
  currency: PlanCurrency;
  plan_key: string | null;
  pack_key: string | null;
  period_start: string | null;
  provider_transaction_id: string | null;
  failure_reason: string | null;
  refund_status: 'needed' | 'requested' | 'failed' | null;
  created_at: string;
  completed_at: string | null;
}

/** billing_packs row joined with its price: a one-off top-up. */
export interface BillingPackRecord {
  key: string;
  name: string;
  metric: 'conversation' | 'voice_second';
  quantity: number;
  validity_days: number;
  sort_order: number;
  is_active: boolean;
}

export type BillingEmailKind =
  | 'payment_succeeded'
  | 'payment_failed'
  | 'subscription_ending'
  | 'subscription_ended';

/** The units usage is counted in. */
export type UsageMetricKey = 'conversation' | 'voice_second';

/** usage_counters row: one metric of one account for one period. */
export interface UsageCounterRecord {
  account_id: string;
  metric: UsageMetricKey;
  period_start: string;
  period_end: string;
  used: number;
  credit_used: number;
  alert_eighty_at: string | null;
  alert_hundred_at: string | null;
  updated_at: string;
}

/** usage_credits row: top-up credit an account holds. */
export interface UsageCreditRecord {
  id: string;
  account_id: string;
  metric: UsageMetricKey;
  quantity_total: number;
  quantity_remaining: number;
  source: 'pack' | 'grant';
  provider_ref: string | null;
  expires_at: string;
  created_at: string;
}

/** A usage_cost_log row as the server writes it (id and created_at default). */
export interface UsageCostLogInsert {
  account_id: string | null;
  tenant_id: string | null;
  conversation_id: string | null;
  turn_index: number | null;
  model: string | null;
  prompt_tokens: number | null;
  cached_tokens: number | null;
  completion_tokens: number | null;
  reasoning_tokens: number | null;
  tts_characters: number | null;
  stt_seconds: number | null;
}

export type AccountMemberRole = 'owner' | 'admin' | 'member';

/** account_members row: links a login to a billing account (and its tenants). */
export interface AccountMemberRecord {
  id: string;
  account_id: string;
  user_id: string;
  role: AccountMemberRole;
  active_tenant_id: string | null;
  created_at: string;
}
