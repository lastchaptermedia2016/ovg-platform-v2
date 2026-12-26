import { describe, expect, it } from "vitest";
import { TenantSchema } from "@/types/database";

// A tenants row exactly as Postgres returns it when only the required
// columns were given on insert: every nullable column without a default
// comes back as null, not as a missing key.
const insertedWithDefaults = {
  id: "7d0f3a52-6f1e-4c4e-9b7e-2f0a8f1b2c3d",
  tenant_id: "ci-live-curl",
  name: "CI Live-Curl Tenant",
  reseller_id: null,
  billing_account_id: null,
  branding_colors: {},
  custom_assets: {},
  show_ovg_branding: true,
  pricing_tier_key: null,
  voice_id: "hannah",
  preferred_voice: "hannah",
  system_prompt: "CI tenant",
  is_active: true,
  allowed_domains: [],
  created_at: "2026-12-26T15:00:00+00:00",
  updated_at: "2026-12-26T15:00:00+00:00",
};

describe("TenantSchema", () => {
  it("accepts a row whose nullable columns are null", () => {
    const parsed = TenantSchema.safeParse(insertedWithDefaults);
    expect(parsed.success).toBe(true);
  });

  it("accepts null in every column the tenants table lets be null", () => {
    const parsed = TenantSchema.safeParse({
      ...insertedWithDefaults,
      branding_colors: null,
      custom_assets: null,
      show_ovg_branding: null,
      is_active: null,
      created_at: null,
      updated_at: null,
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.show_ovg_branding).toBe(true);
    expect(parsed.data.is_active).toBe(true);
    expect(parsed.data.pricing_tier_key).toBeNull();
  });

  it("still rejects a row with no tenant_id", () => {
    const { tenant_id: _omit, ...rest } = insertedWithDefaults;
    expect(TenantSchema.safeParse(rest).success).toBe(false);
  });
});
