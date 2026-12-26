import { supabaseAdmin } from '@/lib/supabase/admin';
import type { Entitlements } from '@/lib/billing/entitlements';
import {
  brandingIsSet,
  periodStartOr,
  personaIsSet,
  setupSteps,
  voiceMinutesFromSeconds,
  type DashboardSummary,
  type RecentLead,
  type UsageFigure,
  type WidgetSite,
} from '@/lib/client/dashboard-summary';

export class DashboardSummaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DashboardSummaryError';
  }
}

function figure(metric: Entitlements['usage']['conversation']): UsageFigure {
  return { used: metric.used, included: metric.included, remaining: metric.remaining };
}

function fail(what: string, message: string): never {
  throw new DashboardSummaryError(`${what} could not be read: ${message}`);
}

/**
 * Reads the dashboard for a tenant (its internal id). Server only: it uses the
 * service role, so the caller checks the signed-in user's access first.
 */
export async function loadDashboardSummary(
  tenant: { id: string; name: string | null },
  entitlements: Entitlements,
  now: Date = new Date(),
): Promise<DashboardSummary> {
  const periodStart = periodStartOr(entitlements.periodStart, now);

  const [config, live, leadsThisPeriod, leadsWaiting, recent, sites, firstMessage] = await Promise.all([
    supabaseAdmin.from('tenants').select('widget_config').eq('id', tenant.id).maybeSingle(),
    supabaseAdmin.rpc('widget_is_live', { p_tenant: tenant.id }),
    supabaseAdmin
      .from('tenant_appointments')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenant.id)
      .gte('created_at', periodStart),
    supabaseAdmin
      .from('tenant_appointments')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenant.id)
      .eq('status', 'LEAD'),
    supabaseAdmin
      .from('tenant_appointments')
      .select('id, client_name, initial_intent, status, created_at')
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(5),
    supabaseAdmin
      .from('widget_sightings')
      .select('host, last_seen_at')
      .eq('tenant_id', tenant.id)
      .order('last_seen_at', { ascending: false })
      .limit(3),
    supabaseAdmin.from('chat_messages').select('id').eq('tenant_id', tenant.id).limit(1),
  ]);

  if (config.error) fail('tenant settings', config.error.message);
  const widgetConfig: unknown = config.data?.widget_config ?? null;
  if (live.error) fail('widget status', live.error.message);
  if (leadsThisPeriod.error) fail('leads', leadsThisPeriod.error.message);
  if (leadsWaiting.error) fail('leads', leadsWaiting.error.message);
  if (recent.error) fail('recent leads', recent.error.message);
  if (sites.error) fail('widget sites', sites.error.message);
  if (firstMessage.error) fail('chats', firstMessage.error.message);

  const isLive = live.data === true;
  const siteRows: WidgetSite[] = (sites.data ?? []).map((row) => ({
    host: String(row.host),
    lastSeenAt: String(row.last_seen_at),
  }));
  const recentLeads: RecentLead[] = (recent.data ?? []).map((row) => ({
    id: String(row.id),
    name: typeof row.client_name === 'string' && row.client_name.trim() ? row.client_name.trim() : null,
    intent: typeof row.initial_intent === 'string' && row.initial_intent.trim() ? row.initial_intent.trim() : null,
    status: typeof row.status === 'string' ? row.status.toUpperCase() : 'LEAD',
    createdAt: String(row.created_at),
  }));

  return {
    businessName: tenant.name?.trim() || null,
    tenantId: tenant.id,
    planName: entitlements.planName,
    live: isLive,
    periodStart,
    periodEnd: entitlements.periodEnd,
    conversations: figure(entitlements.usage.conversation),
    voiceMinutes: voiceMinutesFromSeconds(figure(entitlements.usage.voice_second)),
    leads: {
      thisPeriod: leadsThisPeriod.count ?? 0,
      waiting: leadsWaiting.count ?? 0,
      recent: recentLeads,
    },
    sites: siteRows,
    setup: setupSteps({
      billed: entitlements.accountId !== null,
      live: isLive,
      persona: personaIsSet(widgetConfig),
      branding: brandingIsSet(widgetConfig),
      installed: siteRows.length > 0,
      testChat: (firstMessage.data ?? []).length > 0,
    }),
  };
}
