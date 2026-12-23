import type { WidgetPlanId } from '@/config/widget-plans';
import { withPlan } from './plan-param';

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
 * confirmation link) and then opens onboarding with their plan.
 */
export function authCallbackUrl(origin: string, plan: WidgetPlanId | null): string {
  return `${origin}${SELF_SERVE_ROUTES.authCallback}?next=${encodeURIComponent(onboardingPath(plan))}`;
}
