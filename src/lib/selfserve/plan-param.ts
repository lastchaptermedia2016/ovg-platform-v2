import { WIDGET_PLANS, type WidgetPlanId } from '@/config/widget-plans';

/** The plan a visitor picked on the homepage (?plan=), or null when absent or unknown. */
export function parsePlanParam(value: string | string[] | null | undefined): WidgetPlanId | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  const plan = WIDGET_PLANS.find((candidate) => candidate.id === key);
  return plan ? plan.id : null;
}

/** A path with ?plan= kept when a plan was picked, so the choice follows the visitor. */
export function withPlan(path: string, plan: WidgetPlanId | null): string {
  if (!plan) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}plan=${encodeURIComponent(plan)}`;
}
