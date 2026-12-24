import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: {} }));

import { buildEntitlements, type UsageState } from '../entitlements';

function state(overrides: Partial<UsageState>): UsageState {
  return {
    capped: true,
    status: 'active',
    plan_key: 'growth',
    period_start: '2026-12-01T00:00:00Z',
    period_end: '2027-01-01T00:00:00Z',
    metrics: {
      conversation: { included: 1000, used: 120, credit_remaining: 0, remaining: 880 },
      voice_second: { included: 6000, used: 600, credit_remaining: 0, remaining: 5400 },
    },
    ...overrides,
  };
}

const GROWTH = {
  key: 'growth',
  name: 'Growth',
  max_widgets: 1,
  max_domains_per_widget: 2,
  features: { badge_off: true, live_inbox: true, white_label: false },
};

describe('buildEntitlements', () => {
  it('never caps a reseller-managed client and gives it every feature', () => {
    const managed = buildEntitlements(
      'account-1',
      state({
        capped: false,
        status: 'managed',
        plan_key: null,
        metrics: {
          conversation: { included: null, used: 5000, credit_remaining: 0, remaining: null },
          voice_second: { included: null, used: 90000, credit_remaining: 0, remaining: null },
        },
      }),
      null,
    );
    expect(managed.capped).toBe(false);
    expect(managed.limits).toBeNull();
    expect(managed.features).toEqual({ badge_off: true, live_inbox: true, white_label: true, workspace_switcher: true });
    expect(managed.usage.conversation.remaining).toBeNull();
  });

  it('takes a capped account’s features and limits from its plan row', () => {
    const growth = buildEntitlements('account-2', state({}), GROWTH);
    expect(growth.capped).toBe(true);
    expect(growth.planName).toBe('Growth');
    expect(growth.limits).toEqual({ maxWidgets: 1, maxDomainsPerWidget: 2 });
    expect(growth.features).toEqual({ badge_off: true, live_inbox: true, white_label: false, workspace_switcher: false });
    expect(growth.usage.conversation).toEqual({ included: 1000, used: 120, creditRemaining: 0, remaining: 880 });
  });

  it('gives a capped account without a plan row no features', () => {
    const preview = buildEntitlements('account-3', state({ status: 'unpaid', plan_key: null }), null);
    expect(preview.capped).toBe(true);
    expect(preview.limits).toBeNull();
    expect(Object.values(preview.features).every((on) => on === false)).toBe(true);
  });
});
