import { z } from "zod";

export const TenantSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string(),
  reseller_id: z.string().uuid().nullable().optional(),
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
    .optional(),
  show_ovg_branding: z.boolean().default(false),
  pricing_tier_key: z.string().optional(),
  voice_id: z.string().nullable(),
  preferred_voice: z.string().default("hannah"),
  system_prompt: z.string().nullable(),
  is_active: z.boolean().default(true),
  /** The billing account that owns this tenant (account_members link clients to it). */
  billing_account_id: z.string().uuid().nullable().optional(),
  /** Website domains allowed to load this tenant's widget. */
  allowed_domains: z.array(z.string()).optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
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
  created_at: string;
  updated_at: string;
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
