// The live-chat routes read and write with the service role, so each must
// refuse a signed-in user who asks for another client's tenant.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  user: { id: 'client-a' } as { id: string } | null,
  canAccess: false,
  liveInbox: true,
  writes: [] as string[],
}));

vi.mock('@/lib/auth/server', () => ({
  getUserFromRequest: vi.fn(async () => ({ user: mocks.user, userId: mocks.user?.id ?? null, email: null, error: null })),
}));

vi.mock('@/core/tenant/db', () => ({
  getTenantBySlug: vi.fn(async () => ({ id: 'tenant-b', tenant_id: 'client-b', reseller_id: 'reseller-1' })),
}));

vi.mock('@/lib/auth/tenant-access', () => ({
  userCanAccessTenant: vi.fn(async () => mocks.canAccess),
  tenantForbiddenResponse: () =>
    new Response(JSON.stringify({ error: 'You do not have access to this tenant' }), { status: 403 }),
}));

vi.mock('@/lib/billing/entitlements', () => ({
  tenantHasFeature: vi.fn(async () => mocks.liveInbox),
}));

vi.mock('@/lib/chat/mute-state', () => ({
  applyMuteState: vi.fn(async () => {
    mocks.writes.push('mute');
  }),
}));

vi.mock('@/lib/supabase/admin', () => {
  function chain(table: string): Record<string, unknown> {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'order', 'limit', 'in']) c[m] = vi.fn(() => c);
    c.maybeSingle = vi.fn(async () => ({ data: { conversation_id: 'x', tenant_id: 'tenant-b' }, error: null }));
    c.insert = vi.fn(async () => {
      mocks.writes.push(`insert:${table}`);
      return { error: null };
    });
    c.upsert = vi.fn(async () => {
      mocks.writes.push(`upsert:${table}`);
      return { error: null };
    });
    c.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
    return c;
  }
  return { supabaseAdmin: { from: vi.fn((t: string) => chain(t)) } };
});

import { POST as sendPOST } from '../send/route';
import { POST as mutePOST } from '../mute/route';
import { GET as conversationsGET } from '../conversations/route';
import { PATCH as readPATCH } from '../conversations/read/route';
import { userCanAccessTenant } from '@/lib/auth/tenant-access';

const CONVERSATION = '11111111-1111-4111-8111-111111111111';

function post(url: string, body: unknown, method = 'POST') {
  return new NextRequest(`http://localhost${url}`, { method, body: JSON.stringify(body) });
}

beforeEach(() => {
  mocks.user = { id: 'client-a' };
  mocks.canAccess = false;
  mocks.liveInbox = true;
  mocks.writes.length = 0;
  vi.mocked(userCanAccessTenant).mockClear();
});

describe('live chat routes refuse another client\'s tenant', () => {
  it('send: 403 and nothing written', async () => {
    const res = await sendPOST(post('/api/chat/send', { tenantId: 'client-b', message: 'hi', conversationId: CONVERSATION }));
    expect(res.status).toBe(403);
    expect(mocks.writes).toEqual([]);
    expect(vi.mocked(userCanAccessTenant)).toHaveBeenCalledWith('client-a', 'tenant-b');
  });

  it('mute: 403 and nothing written', async () => {
    const res = await mutePOST(post('/api/chat/mute', { tenantId: 'client-b', conversationId: CONVERSATION, action: 'mute' }));
    expect(res.status).toBe(403);
    expect(mocks.writes).toEqual([]);
  });

  it('conversations: 403 for a signed-in user without access', async () => {
    const res = await conversationsGET(new NextRequest('http://localhost/api/chat/conversations?tenantId=client-b'));
    expect(res.status).toBe(403);
  });

  it('conversations: 401 when signed out (it used to answer anyone)', async () => {
    mocks.user = null;
    const res = await conversationsGET(new NextRequest('http://localhost/api/chat/conversations?tenantId=client-b'));
    expect(res.status).toBe(401);
    expect(vi.mocked(userCanAccessTenant)).not.toHaveBeenCalled();
  });

  it('mark as read: 403 and nothing written', async () => {
    const res = await readPATCH(post('/api/chat/conversations/read', { tenantId: 'client-b', conversationId: CONVERSATION }, 'PATCH'));
    expect(res.status).toBe(403);
    expect(mocks.writes).toEqual([]);
  });
});

describe('live chat routes still serve a user with access', () => {
  it('send: writes the message for the tenant owner or its reseller staff', async () => {
    mocks.canAccess = true;
    const res = await sendPOST(post('/api/chat/send', { tenantId: 'client-b', message: 'hi' }));
    expect(res.status).toBe(200);
    expect(mocks.writes).toContain('insert:chat_messages');
  });

  it('conversations: 200 for a user with access', async () => {
    mocks.canAccess = true;
    const res = await conversationsGET(new NextRequest('http://localhost/api/chat/conversations?tenantId=client-b'));
    expect(res.status).toBe(200);
  });
});

describe('replying and pausing the AI follow the plan', () => {
  it('send: 403 naming the feature, nothing written, when the plan has no live inbox', async () => {
    mocks.canAccess = true;
    mocks.liveInbox = false;
    const res = await sendPOST(post('/api/chat/send', { tenantId: 'client-b', message: 'hi' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ feature: 'live_inbox' });
    expect(mocks.writes).toEqual([]);
  });

  it('mute: 403 naming the feature, nothing written, when the plan has no live inbox', async () => {
    mocks.canAccess = true;
    mocks.liveInbox = false;
    const res = await mutePOST(post('/api/chat/mute', { tenantId: 'client-b', conversationId: CONVERSATION, action: 'mute' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ feature: 'live_inbox' });
    expect(mocks.writes).toEqual([]);
  });

  it('conversations: still readable without the feature', async () => {
    mocks.canAccess = true;
    mocks.liveInbox = false;
    const res = await conversationsGET(new NextRequest('http://localhost/api/chat/conversations?tenantId=client-b'));
    expect(res.status).toBe(200);
  });
});
