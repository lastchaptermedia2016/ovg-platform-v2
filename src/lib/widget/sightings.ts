import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Records that a tenant's widget loaded on a website (widget_sightings).
 * record_widget_sighting is server-only, so this runs with the service role.
 * A failure is logged and never reaches the visitor.
 */
export async function recordWidgetSighting(tenant: string, host: string): Promise<void> {
  const { error } = await supabaseAdmin.rpc('record_widget_sighting', { p_tenant: tenant, p_host: host });
  if (error) console.error('[widget] could not record where the widget runs:', error.message);
}
