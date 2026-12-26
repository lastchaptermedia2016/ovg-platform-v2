import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { BillingState } from '@/lib/billing/state';

// ── Database rows the route reads ───────────────────────────────────────────
const db = {
  tenantRow: null as null | { billing_account_id: string | null; provider: unknown },
  tenantError: null as null | { message: string },
  memberRow: null as null | { role: string },
};

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const single = () => {
        if (table === 'tenants') return Promise.resolve({ data: db.tenantRow, error: db.tenantError });
        if (table === 'account_members') return Promise.resolve({ data: db.memberRow, error: null });
        throw new Error(`unexpected table ${table}`);
      };
      const chain = { select: () => chain, eq: () => chain, maybeSingle: single };
      return chain;
    },
  },
}));

const getUserFromRequest = vi.fn();
vi.mock('@/lib/auth/server', () => ({
  getUserFromRequest: (...args: unknown[]) => getUserFromRequest(...args),
}));

const getTenantBySlug = vi.fn();
vi.mock('@/core/tenant/db', () => ({
  getTenantBySlug: (...args: unknown[]) => getTenantBySlug(...args),
}));

const userCanAccessTenant = vi.fn();
vi.mock('@/lib/auth/tenant-access', () => ({
  userCanAccessTenant: (...args: unknown[]) => userCanAccessTenant(...args),
}));

const getBillingState = vi.fn();
vi.mock('@/lib/billing/state', () => ({
  getBillingState: (...args: unknown[]) => getBillingState(...args),
}));

import { GET } from '../route';

const RESELLER = { name: 'Lastchapter AI', logo_url: null, branding_colors: null, branding: null };

function planState(overrides: Partial<BillingState> = {}): BillingState {
  return {
    status: 'active',
    managed: false,
    currency: 'ZAR',
    countryCode: 'ZA',
    countryEditable: false,
    checkoutAllowed: true,
    planKey: 'starter',
    card: { brand: 'visa', last4: '4081', exp: '12/28', saved: true },
    subscription: null,
    suspendedEndsAt: null,
    plans: [],
    packs: [],
    ...overrides,
  };
}

function get(tenantId: string | null = 'zeeder') {
  const url = new URL('https://example.test/api/billing/state');
  if (tenantId !== null) url.searchParams.set('tenantId', tenantId);
  return GET(new NextRequest(url));
}

beforeEach(() => {
  vi.clearAllMocks();
  getUserFromRequest.mockResolvedValue({ user: { id: 'user-1' }, userId: 'user-1', email: null, error: null });
  getTenantBySlug.mockResolvedValue({ id: 'tenant-1' });
  userCanAccessTenant.mockResolvedValue(false);
  getBillingState.mockResolvedValue(planState());
  db.tenantRow = { billing_account_id: 'account-1', provider: RESELLER };
  db.tenantError = null;
  db.memberRow = null;
});

describe('GET /api/billing/state', () => {
  it('shows reseller staff a managed client as managed by the reseller, with no error', async () => {
    getBillingState.mockResolvedValue(planState({ managed: true, status: 'managed' }));
    userCanAccessTenant.mockResolvedValue(true);

    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ view: 'managed', viewer: 'staff', providerName: 'Lastchapter AI' });
    expect(userCanAccessTenant).toHaveBeenCalledWith('user-1', 'tenant-1');
  });

  it('shows a member of a managed account who looks after their plan', async () => {
    getBillingState.mockResolvedValue(planState({ managed: true, status: 'managed' }));
    db.memberRow = { role: 'owner' };

    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ view: 'managed', viewer: 'member', providerName: 'Lastchapter AI' });
  });

  it('treats a tenant with no billing account as managed by its reseller', async () => {
    db.tenantRow = { billing_account_id: null, provider: RESELLER };
    userCanAccessTenant.mockResolvedValue(true);

    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ view: 'managed', viewer: 'staff', providerName: 'Lastchapter AI' });
    expect(getBillingState).not.toHaveBeenCalled();
  });

  it('names no provider when the tenant has none, rather than a made-up name', async () => {
    db.tenantRow = { billing_account_id: null, provider: null };
    userCanAccessTenant.mockResolvedValue(true);

    const body = await (await get()).json();
    expect(body).toEqual({ view: 'managed', viewer: 'staff', providerName: null });
  });

  it('shows a member their own plan, with the card and owner flag', async () => {
    db.memberRow = { role: 'owner' };

    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.view).toBe('plan');
    expect(body.viewer).toBe('member');
    expect(body.isOwner).toBe(true);
    expect(body.card).toEqual({ brand: 'visa', last4: '4081', exp: '12/28', saved: true });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('shows staff a direct client plan read-only, without the card details', async () => {
    userCanAccessTenant.mockResolvedValue(true);

    const body = await (await get()).json();
    expect(body.view).toBe('plan');
    expect(body.viewer).toBe('staff');
    expect(body.isOwner).toBe(false);
    expect(body.card).toEqual({ brand: null, last4: null, exp: null, saved: false });
  });

  it('refuses a signed-in user who is neither a member nor allowed to reach the tenant', async () => {
    const res = await get();
    expect(res.status).toBe(403);
    expect(getBillingState).not.toHaveBeenCalled();
  });

  it('refuses a caller with no session', async () => {
    getUserFromRequest.mockResolvedValue({ user: null, userId: null, email: null, error: new Error('Unauthorized') });

    const res = await get();
    expect(res.status).toBe(401);
    expect(getTenantBySlug).not.toHaveBeenCalled();
  });

  it('answers 400 without a tenant and 404 for an unknown one', async () => {
    expect((await get(null)).status).toBe(400);
    getTenantBySlug.mockResolvedValue(null);
    expect((await get('nope')).status).toBe(404);
  });

  it('answers 503 when the tenant row cannot be read', async () => {
    db.tenantError = { message: 'boom' };
    expect((await get()).status).toBe(503);
  });

  it('answers 503 when the plan state cannot be read, never a raw error', async () => {
    db.memberRow = { role: 'member' };
    getBillingState.mockRejectedValue(new Error('relation does not exist'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await get();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).not.toMatch(/relation/);
  });
});
