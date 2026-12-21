// The reseller client list is read with the service role, so only that
// reseller's staff may get it. It used to answer anyone who knew the slug.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  user: { id: 'staff-1' } as { id: string } | null,
  isStaff: true,
  listed: false,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: mocks.user }, error: null })) },
  })),
}));

vi.mock('@/lib/db/resolve-reseller', () => ({
  resolveResellerId: vi.fn(async () => 'reseller-1'),
}));

vi.mock('@/lib/auth/tenant-access', () => ({
  userIsResellerStaff: vi.fn(async () => mocks.isStaff),
}));

vi.mock('@/lib/supabase/admin', () => {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'eq']) c[m] = vi.fn(() => c);
  c.order = vi.fn(async () => {
    mocks.listed = true;
    return { data: [{ id: 't-1', name: 'Client One' }], error: null };
  });
  return { supabaseAdmin: { from: vi.fn(() => c) } };
});

import { GET } from '../route';
import { userIsResellerStaff } from '@/lib/auth/tenant-access';

function get() {
  return GET(new NextRequest('http://localhost/api/reseller/acme/clients'), {
    params: Promise.resolve({ resellerSlug: 'acme' }),
  });
}

beforeEach(() => {
  mocks.user = { id: 'staff-1' };
  mocks.isStaff = true;
  mocks.listed = false;
});

describe('GET /api/reseller/[resellerSlug]/clients', () => {
  it('401 when signed out, and lists nothing', async () => {
    mocks.user = null;
    const res = await get();
    expect(res.status).toBe(401);
    expect(mocks.listed).toBe(false);
  });

  it('403 for a signed-in user who is not staff of the reseller (for example one of its clients)', async () => {
    mocks.isStaff = false;
    const res = await get();
    expect(res.status).toBe(403);
    expect(mocks.listed).toBe(false);
  });

  it('lists the clients for reseller staff', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: 't-1', name: 'Client One' }]);
    expect(vi.mocked(userIsResellerStaff)).toHaveBeenCalledWith('staff-1', 'reseller-1');
  });
});
