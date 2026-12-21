/**
 * Reseller staff link a client's login to that client by hand.
 *
 * All checks run in the database (list_client_logins, link_client_login,
 * unlink_client_login): only staff of the client's reseller can list, only
 * admins and managers can change, and only for clients billed through the
 * reseller. These helpers call those functions with the signed-in user's
 * session and turn their errors into messages for the console.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface ClientLogin {
  userId: string;
  email: string;
  role: 'owner' | 'admin' | 'member';
  signedUpAt: string | null;
  linkedAt: string | null;
}

export type ClientLoginResult<T> = { ok: true; data: T } | { ok: false; message: string };

interface RpcError {
  code?: string;
  hint?: string | null;
  message?: string;
}

interface ClientLoginRow {
  user_id: string;
  email: string;
  role: ClientLogin['role'];
  signed_up_at: string | null;
  linked_at: string | null;
}

export function clientLoginErrorMessage(error: RpcError | null | undefined): string {
  if (error?.code === '42501') {
    return 'Only reseller admins and managers can change client logins.';
  }
  if (error?.code === 'P0002') {
    return 'No login uses that email yet. Ask your client to sign up first, then try again.';
  }
  if (error?.code === '22023') {
    return 'Enter the email address your client signed up with.';
  }
  if (error?.hint === 'direct_account') {
    return 'This client pays you directly and manages its own logins.';
  }
  return 'Could not update client logins. Please try again.';
}

export async function listClientLogins(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<ClientLoginResult<ClientLogin[]>> {
  const { data, error } = await supabase.rpc('list_client_logins', { p_tenant: tenantId });
  if (error) return { ok: false, message: clientLoginErrorMessage(error) };
  const rows = (data ?? []) as ClientLoginRow[];
  return {
    ok: true,
    data: rows.map((row) => ({
      userId: row.user_id,
      email: row.email,
      role: row.role,
      signedUpAt: row.signed_up_at,
      linkedAt: row.linked_at,
    })),
  };
}

export async function linkClientLogin(
  supabase: SupabaseClient,
  tenantId: string,
  email: string,
): Promise<ClientLoginResult<'linked' | 'already_linked'>> {
  const trimmed = email.trim();
  if (!trimmed) {
    return { ok: false, message: clientLoginErrorMessage({ code: '22023' }) };
  }
  const { data, error } = await supabase.rpc('link_client_login', {
    p_tenant: tenantId,
    p_email: trimmed,
  });
  if (error) return { ok: false, message: clientLoginErrorMessage(error) };
  return { ok: true, data: data === 'already_linked' ? 'already_linked' : 'linked' };
}

export async function unlinkClientLogin(
  supabase: SupabaseClient,
  tenantId: string,
  userId: string,
): Promise<ClientLoginResult<null>> {
  const { error } = await supabase.rpc('unlink_client_login', {
    p_tenant: tenantId,
    p_user: userId,
  });
  if (error) return { ok: false, message: clientLoginErrorMessage(error) };
  return { ok: true, data: null };
}
