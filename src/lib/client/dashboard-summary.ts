/**
 * The client dashboard's figures and setup state, as the server route
 * (/api/client/dashboard) returns them. Types and pure helpers only, so the
 * browser can import them; the reads are in dashboard-summary-loader.ts.
 */

/** One usage figure for this period. included and remaining are null when not capped. */
export interface UsageFigure {
  used: number;
  included: number | null;
  remaining: number | null;
}

export interface RecentLead {
  id: string;
  name: string | null;
  intent: string | null;
  status: string;
  createdAt: string;
}

export interface WidgetSite {
  host: string;
  lastSeenAt: string;
}

export type SetupStepKey = 'plan' | 'persona' | 'branding' | 'install' | 'test_chat';

export interface SetupStep {
  key: SetupStepKey;
  done: boolean;
}

export interface DashboardSummary {
  businessName: string | null;
  /** tenants.id, for the embed code and the test chat. */
  tenantId: string;
  planName: string | null;
  /** Whether the widget may load on a website now (public.widget_is_live). */
  live: boolean;
  periodStart: string;
  periodEnd: string | null;
  conversations: UsageFigure;
  /** Voice use in whole minutes. */
  voiceMinutes: UsageFigure;
  leads: {
    /** Leads that came in since periodStart. */
    thisPeriod: number;
    /** Leads nobody has marked contacted or archived yet. */
    waiting: number;
    recent: RecentLead[];
  };
  sites: WidgetSite[];
  setup: SetupStep[];
}

/** Seconds as whole minutes: used rounds up (a started minute counts), allowances round down. */
export function voiceMinutesFromSeconds(seconds: UsageFigure): UsageFigure {
  return {
    used: Math.ceil(seconds.used / 60),
    included: seconds.included === null ? null : Math.floor(seconds.included / 60),
    remaining: seconds.remaining === null ? null : Math.floor(seconds.remaining / 60),
  };
}

/** The start of the period: the billing period's, else the first of this month (UTC). */
export function periodStartOr(periodStart: string | null, now: Date): string {
  if (periodStart) return periodStart;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function filled(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Whether the persona has been set in the Persona studio (widget_config.aiPersona or ai_settings). */
export function personaIsSet(widgetConfig: unknown): boolean {
  const config = record(widgetConfig);
  if (!config) return false;
  const persona = record(config.aiPersona);
  if (persona && ['name', 'systemPrompt', 'conversationStyle'].some((key) => filled(persona[key]))) return true;
  const settings = record(config.ai_settings);
  return !!settings && Object.keys(settings).length > 0;
}

/** Whether branding has been set in the Branding studio: a logo or a colour. The name from sign-up does not count. */
export function brandingIsSet(widgetConfig: unknown): boolean {
  const branding = record(record(widgetConfig)?.branding);
  if (!branding) return false;
  return ['logoUrl', 'primaryColor', 'accentColor'].some((key) => filled(branding[key]));
}

/** The client's logo from the Branding studio, or null. */
export function businessLogoUrl(widgetConfig: unknown): string | null {
  const logo = record(record(widgetConfig)?.branding)?.logoUrl;
  return filled(logo) ? (logo as string).trim() : null;
}

/**
 * The setup checklist, in order. The plan step shows only for an account that
 * bills itself and is not live yet; a reseller-managed client has no plan to choose.
 */
export function setupSteps(input: {
  billed: boolean;
  live: boolean;
  persona: boolean;
  branding: boolean;
  installed: boolean;
  testChat: boolean;
}): SetupStep[] {
  const steps: SetupStep[] = [];
  if (input.billed && !input.live) steps.push({ key: 'plan', done: false });
  steps.push(
    { key: 'persona', done: input.persona },
    { key: 'branding', done: input.branding },
    { key: 'install', done: input.installed },
    { key: 'test_chat', done: input.testChat },
  );
  return steps;
}

export function setupIsComplete(steps: SetupStep[]): boolean {
  return steps.every((step) => step.done);
}
