import { describe, expect, it } from 'vitest';
import { WIDGET_PLANS } from '@/config/widget-plans';
import { parsePlanParam, withPlan } from '../plan-param';
import { authCallbackUrl, onboardingPath } from '../routes';

describe('parsePlanParam', () => {
  it('accepts every plan in the catalogue, in any case', () => {
    for (const plan of WIDGET_PLANS) {
      expect(parsePlanParam(plan.id.toUpperCase())).toBe(plan.id);
    }
  });

  it('takes the first value of a repeated parameter', () => {
    expect(parsePlanParam([WIDGET_PLANS[0].id, 'other'])).toBe(WIDGET_PLANS[0].id);
  });

  it('refuses unknown or missing plans', () => {
    expect(parsePlanParam('enterprise-free')).toBeNull();
    expect(parsePlanParam(undefined)).toBeNull();
    expect(parsePlanParam('')).toBeNull();
  });
});

describe('plan in redirects', () => {
  const plan = WIDGET_PLANS[1].id;

  it('adds the plan to a path', () => {
    expect(withPlan('/sign-up', plan)).toBe(`/sign-up?plan=${plan}`);
    expect(withPlan('/x?a=1', plan)).toBe(`/x?a=1&plan=${plan}`);
    expect(withPlan('/sign-up', null)).toBe('/sign-up');
  });

  it('keeps the plan through the auth callback into onboarding', () => {
    const url = new URL(authCallbackUrl('https://app.example', plan));
    expect(url.pathname).toBe('/api/auth/callback');
    expect(url.searchParams.get('next')).toBe(onboardingPath(plan));
    expect(onboardingPath(plan)).toBe(`/onboarding?plan=${plan}`);
  });
});
