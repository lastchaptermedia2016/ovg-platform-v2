// resolveClientTenant asks the database which tenant this login may open
// (public.resolve_client_tenant, keyed on auth.uid()) and never accepts a
// tenant id from the caller.
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveClientTenant, setActiveClientTenant } from '../resolveClientTenant';

vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }));

type RpcResult = { data: unknown; error: unknown };
type TenantResult = { data: unknown; error: unknown };

function makeClient(rpcResult: RpcResult, tenantResult: TenantResult = { data: null, error: null }) {
  const eq = vi.fn(() => ({ maybeSingle: () => Promise.resolve(tenantResult) }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  const rpc = vi.fn(() => Promise.resolve(rpcResult));
  return { client: { rpc, from } as unknown as SupabaseClient, rpc, from, eq };
}

describe('resolveClientTenant', () => {
  it('returns the tenant, its reseller and how the user reaches it', async () => {
    const { client, rpc, eq } = makeClient(
      {
        data: [{ tenant_id: 't-1', reseller_id: 'r-1', reseller_slug: 'acme', access: 'member' }],
        error: null,
      },
      { data: { id: 't-1', widget_config: { greeting: 'hi' } }, error: null },
    );

    const result = await resolveClientTenant(client);

    expect(rpc).toHaveBeenCalledWith('resolve_client_tenant');
    expect(eq).toHaveBeenCalledWith('id', 't-1');
    expect(result).toEqual({
      data: 't-1',
      widget_config: { greeting: 'hi' },
      resellerId: 'r-1',
      resellerSlug: 'acme',
      access: 'member',
      error: null,
    });
  });

  it('reports reseller staff as staff', async () => {
    const { client } = makeClient(
      { data: [{ tenant_id: 't-2', reseller_id: 'r-1', reseller_slug: 'acme', access: 'staff' }], error: null },
      { data: { id: 't-2', widget_config: null }, error: null },
    );
    const result = await resolveClientTenant(client);
    expect(result.data).toBe('t-2');
    expect(result.access).toBe('staff');
  });

  it('returns no tenant when the login has none', async () => {
    const { client, from } = makeClient({ data: [], error: null });
    const result = await resolveClientTenant(client);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(from).not.toHaveBeenCalled();
  });

  it('passes the database error through', async () => {
    const dbError = { message: 'boom', code: 'XX000' };
    const { client } = makeClient({ data: null, error: dbError });
    const result = await resolveClientTenant(client);
    expect(result.data).toBeNull();
    expect(result.error).toBe(dbError);
  });

  it('returns no tenant when the tenant row is not readable for this user', async () => {
    const { client } = makeClient(
      { data: [{ tenant_id: 't-3', reseller_id: 'r-1', reseller_slug: 'acme', access: 'member' }], error: null },
      { data: null, error: null },
    );
    const result = await resolveClientTenant(client);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
  });
});

describe('setActiveClientTenant', () => {
  it('asks the database to remember the tenant (it refuses tenants the user cannot reach)', async () => {
    const { client, rpc } = makeClient({ data: null, error: null });
    const result = await setActiveClientTenant('t-9', client);
    expect(rpc).toHaveBeenCalledWith('set_active_tenant', { p_tenant: 't-9' });
    expect(result.error).toBeNull();
  });

  it('returns the refusal', async () => {
    const refusal = { message: 'No access to this tenant', code: '42501' };
    const { client } = makeClient({ data: null, error: refusal });
    const result = await setActiveClientTenant('t-9', client);
    expect(result.error).toBe(refusal);
  });
});
