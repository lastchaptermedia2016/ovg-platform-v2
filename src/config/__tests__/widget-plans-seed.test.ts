// The homepage sells the plans in widget-plans.ts; the caps enforce the plans
// seeded in the usage-caps migration. The two must say the same thing.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WIDGET_PLANS } from '../widget-plans';

const MIGRATION = fileURLToPath(
  new URL('../../../supabase/migrations/20261224190000_usage_caps.sql', import.meta.url),
);
const sql = readFileSync(MIGRATION, 'utf8');

function section(start: string, end: string): string {
  const from = sql.indexOf(start);
  const to = sql.indexOf(end, from);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return sql.slice(from, to);
}

const planRows = [
  ...section('insert into public.plans', 'on conflict (key) do nothing').matchAll(
    /\('(\w+)',\s*'([^']+)',\s*\d+,\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*(true|false),\s*'(\{[^']*\})'\)/g,
  ),
].map((m) => ({
  key: m[1],
  name: m[2],
  conversations: Number(m[3]),
  voiceSeconds: Number(m[4]),
  widgets: Number(m[5]),
  websitesPerWidget: Number(m[6]),
  features: JSON.parse(m[8]) as Record<string, boolean>,
}));

const prices = [
  ...section('insert into public.plan_prices', 'on conflict (plan_key, currency').matchAll(/\('(\w+)',\s*'(\w+)',\s*(\d+)\)/g),
].map((m) => ({ plan: m[1], currency: m[2], amountMinor: Number(m[3]) }));

describe('plans seeded for the caps match the plans on sale', () => {
  it('has the same plans', () => {
    expect(planRows.map((p) => p.key)).toEqual(WIDGET_PLANS.map((p) => p.id));
  });

  for (const plan of WIDGET_PLANS) {
    it(`${plan.name}: allowances, limits and prices`, () => {
      const row = planRows.find((p) => p.key === plan.id);
      expect(row).toBeDefined();
      expect(row!.name).toBe(plan.name);
      expect(row!.conversations).toBe(plan.allowances.conversations);
      expect(row!.voiceSeconds).toBe(plan.allowances.voiceMinutes * 60);
      expect(row!.widgets).toBe(plan.allowances.widgets);
      expect(row!.websitesPerWidget).toBe(plan.allowances.websitesPerWidget);
      for (const [currency, amount] of Object.entries(plan.monthlyPriceMinor)) {
        expect(prices).toContainEqual({ plan: plan.id, currency, amountMinor: amount });
      }
    });
  }

  it('turns the badge off and the live inbox on from Growth up, as the plan cards say', () => {
    const features = Object.fromEntries(planRows.map((p) => [p.key, p.features]));
    expect(features.starter).toMatchObject({ badge_off: false, live_inbox: false });
    for (const key of ['growth', 'pro', 'agency']) {
      expect(features[key]).toMatchObject({ badge_off: true, live_inbox: true });
    }
    expect(features.pro.white_label).toBe(true);
    expect(features.agency.workspace_switcher).toBe(true);
  });
});
