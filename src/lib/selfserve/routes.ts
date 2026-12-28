import type { WidgetPlanId } from '@/config/widget-plans';
import { withPlan } from './plan-param';
import { TERMS_PARAM } from './terms-agreement';

/** Where a new self-serve customer goes after signing up, and where they land when set up. */
export const SELF_SERVE_ROUTES = {
  onboarding: '/onboarding',
  clientHome: '/client/dashboard',
  authCallback: '/api/auth/callback',
} as const;

/** The onboarding page, keeping the plan the visitor picked. */
export function onboardingPath(plan: WidgetPlanId | null): string {
  return withPlan(SELF_SERVE_ROUTES.onboarding, plan);
}

/**
 * The auth callback URL that signs the visitor in (after Google or an email
 * confirmation link) and then opens onboarding with their plan. With a terms
 * version, the callback records that the visitor ticked the terms box before
 * leaving for Google.
 */
export function authCallbackUrl(
  origin: string,
  plan: WidgetPlanId | null,
  options: { termsVersion?: string } = {},
): string {
  const url = new URL(SELF_SERVE_ROUTES.authCallback, origin);
  url.searchParams.set('next', onboardingPath(plan));
  if (options.termsVersion) url.searchParams.set(TERMS_PARAM, options.termsVersion);
  return url.toString();
}
