import { supabaseAdmin } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a widget may load on a website (public.widget_is_live).
 *
 * A self-serve account that has not paid (or is suspended or ended) is in
 * preview: its widget shows only to its own signed-in team. Reseller-managed
 * clients and widgets with no billing account are always live.
 *
 * Preview is a commercial gate, not a security boundary, so when the check
 * itself fails the widget stays up (fail open) rather than taking every paying
 * client's widget down with it. The failure is logged.
 */
export async function isWidgetLive(tenant: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc('widget_is_live', { p_tenant: tenant });
  if (error) {
    console.error('[widget] widget_is_live failed; serving the widget', error.message);
    return true;
  }
  return data === true;
}

/**
 * Whether the person loading the widget is signed in to this app and may open
 * the tenant (row-level security decides). This is how the owner previews an
 * unpaid widget. A visitor on a customer's website never qualifies: the app's
 * session cookies are SameSite=Lax, so a cross-site iframe does not send them.
 */
export async function viewerCanPreview(tenant: string): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;

  // Same lookup as get_public_widget_config: the primary key when the value is
  // a UUID, and always the public tenant_id (which can be UUID-shaped too).
  const query = supabase.from('tenants').select('id').limit(1);
  const { data, error } = UUID_PATTERN.test(tenant)
    ? await query.or(`id.eq.${tenant},tenant_id.eq.${tenant}`)
    : await query.eq('tenant_id', tenant);
  if (error) {
    console.error('[widget] preview access check failed', error.message);
    return false;
  }
  return (data ?? []).length > 0;
}
