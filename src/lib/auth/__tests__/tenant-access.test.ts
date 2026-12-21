// The server-side access checks call the same database functions the RLS
// policies use, and fail closed on any error.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc } }));

import { userCanAccessTenant, userIsResellerStaff } from '../tenant-access';

beforeEach(() => {
  rpc.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('userCanAccessTenant', () => {
  it('asks the database for this user and tenant', async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await expect(userCanAccessTenant('u-1', 't-1')).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('user_can_access_tenant', { p_user: 'u-1', p_tenant: 't-1' });
  });

  it('refuses when the database says no', async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    await expect(userCanAccessTenant('u-1', 't-2')).resolves.toBe(false);
  });

  it('refuses on a database error', async () => {
    rpc.mockResolvedValue({ data: true, error: { message: 'boom' } });
    await expect(userCanAccessTenant('u-1', 't-1')).resolves.toBe(false);
  });

  it('refuses when the call throws', async () => {
    rpc.mockRejectedValue(new Error('network'));
    await expect(userCanAccessTenant('u-1', 't-1')).resolves.toBe(false);
  });

  it('refuses without asking when an id is missing', async () => {
    await expect(userCanAccessTenant('', 't-1')).resolves.toBe(false);
    await expect(userCanAccessTenant('u-1', '')).resolves.toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('only accepts a literal true', async () => {
    rpc.mockResolvedValue({ data: 'true', error: null });
    await expect(userCanAccessTenant('u-1', 't-1')).resolves.toBe(false);
  });
});

describe('userIsResellerStaff', () => {
  it('asks the database for this user and reseller', async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await expect(userIsResellerStaff('u-1', 'r-1')).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('user_is_reseller_staff', { p_user: 'u-1', p_reseller: 'r-1' });
  });

  it('refuses a client of the reseller', async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    await expect(userIsResellerStaff('client-1', 'r-1')).resolves.toBe(false);
  });

  it('refuses on a database error', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(userIsResellerStaff('u-1', 'r-1')).resolves.toBe(false);
  });
});
