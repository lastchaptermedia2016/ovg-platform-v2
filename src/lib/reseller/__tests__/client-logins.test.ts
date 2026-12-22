// The database decides who may list, link and remove client logins. These
// helpers must pass the tenant and email through unchanged and turn each
// refusal into a clear message, never into a success.
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  clientLoginErrorMessage,
  linkClientLogin,
  listClientLogins,
  unlinkClientLogin,
} from '../client-logins';

function makeClient(result: { data: unknown; error: unknown }) {
  const rpc = vi.fn(() => Promise.resolve(result));
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe('listClientLogins', () => {
  it('maps the database rows', async () => {
    const { client, rpc } = makeClient({
      data: [{ user_id: 'u-1', email: 'a@x.test', role: 'owner', signed_up_at: '2026-12-21T10:00:00Z', linked_at: null }],
      error: null,
    });
    const result = await listClientLogins(client, 't-1');
    expect(rpc).toHaveBeenCalledWith('list_client_logins', { p_tenant: 't-1' });
    expect(result).toEqual({
      ok: true,
      data: [{ userId: 'u-1', email: 'a@x.test', role: 'owner', signedUpAt: '2026-12-21T10:00:00Z', linkedAt: null }],
    });
  });

  it('returns a refusal for staff of another reseller', async () => {
    const { client } = makeClient({ data: null, error: { code: '42501' } });
    const result = await listClientLogins(client, 't-1');
    expect(result.ok).toBe(false);
  });
});

describe('linkClientLogin', () => {
  it('sends the trimmed email and reports a new link', async () => {
    const { client, rpc } = makeClient({ data: 'linked', error: null });
    const result = await linkClientLogin(client, 't-1', '  client@x.test ');
    expect(rpc).toHaveBeenCalledWith('link_client_login', { p_tenant: 't-1', p_email: 'client@x.test' });
    expect(result).toEqual({ ok: true, data: 'linked' });
  });

  it('reports a login that was already linked', async () => {
    const { client } = makeClient({ data: 'already_linked', error: null });
    expect(await linkClientLogin(client, 't-1', 'client@x.test')).toEqual({ ok: true, data: 'already_linked' });
  });

  it('does not call the database with an empty email', async () => {
    const { client, rpc } = makeClient({ data: 'linked', error: null });
    const result = await linkClientLogin(client, 't-1', '   ');
    expect(rpc).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
  });

  it('turns a refusal into a failure', async () => {
    const { client } = makeClient({ data: null, error: { code: '42501', message: 'nope' } });
    expect(await linkClientLogin(client, 't-1', 'client@x.test')).toEqual({
      ok: false,
      message: 'Only reseller admins and managers can change client logins.',
    });
  });
});

describe('unlinkClientLogin', () => {
  it('passes the tenant and user through', async () => {
    const { client, rpc } = makeClient({ data: null, error: null });
    expect(await unlinkClientLogin(client, 't-1', 'u-1')).toEqual({ ok: true, data: null });
    expect(rpc).toHaveBeenCalledWith('unlink_client_login', { p_tenant: 't-1', p_user: 'u-1' });
  });

  it('turns a refusal into a failure', async () => {
    const { client } = makeClient({ data: null, error: { code: '42501' } });
    expect((await unlinkClientLogin(client, 't-1', 'u-1')).ok).toBe(false);
  });
});

describe('clientLoginErrorMessage', () => {
  it('explains each refusal', () => {
    expect(clientLoginErrorMessage({ code: 'P0002' })).toMatch(/sign up first/);
    expect(clientLoginErrorMessage({ code: '22023' })).toMatch(/Enter the email/);
    expect(clientLoginErrorMessage({ code: 'P0001', hint: 'direct_account' })).toMatch(/manages its own logins/);
    expect(clientLoginErrorMessage({ code: 'XX000' })).toMatch(/try again/);
    expect(clientLoginErrorMessage(null)).toMatch(/try again/);
  });
});
