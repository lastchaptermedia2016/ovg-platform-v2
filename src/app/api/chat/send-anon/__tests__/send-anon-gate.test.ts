// Access, limit and size gates on /api/chat/send-anon.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { getTenantBySlug } from '@/core/tenant/db';
import { isAnonRateLimited, isUserRateLimited } from '@/lib/rate-limit/tenant-rate-limit';
import { CHAT_MESSAGE_MAX_CHARS } from '@/lib/security/public-ai-limits';

vi.mock('@/lib/supabase/admin', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['from', 'select', 'eq', 'in', 'order', 'limit', 'update', 'insert']) {
    chain[m] = vi.fn().mockImplementation(() => chain);
  }
  chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
  chain.then = (onFulfilled: (v: { data: unknown[]; error: null }) => unknown) =>
    Promise.resolve({ data: [], error: null }).then(onFulfilled);
  return { supabaseAdmin: chain };
});
vi.mock('@/lib/auth/server', () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock('@/core/tenant/db', () => ({ getTenantBySlug: vi.fn() }));
vi.mock('@/lib/rate-limit/tenant-rate-limit', () => ({
  isAnonRateLimited: vi.fn(),
  isUserRateLimited: vi.fn(),
}));

const mockAuth = vi.mocked(getAuthenticatedUser);
const mockTenant = vi.mocked(getTenantBySlug);
const mockAnonLimit = vi.mocked(isAnonRateLimited);
const mockUserLimit = vi.mocked(isUserRateLimited);

const TENANT = {
  id: 'tenant-internal',
  tenant_id: 'demo',
  name: 'Demo',
  branding_colors: {},
  show_ovg_branding: false,
  voice_id: null,
  preferred_voice: 'hannah',
  system_prompt: null,
  is_active: true,
};

const CONVERSATION = '44444444-4444-4444-4444-444444444444';

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest('http://localhost/api/chat/send-anon', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.mockResolvedValue({ user: null, userId: null, email: null, error: new Error('Unauthorized') });
  mockTenant.mockResolvedValue(TENANT);
  mockAnonLimit.mockResolvedValue({ limited: false });
  mockUserLimit.mockResolvedValue({ limited: false });
});

describe('POST /api/chat/send-anon gate', () => {
  it('rejects an unknown tenant with 404', async () => {
    mockTenant.mockResolvedValue(null);
    const res = await post({ tenantId: 'nobody', message: 'hi', conversationId: CONVERSATION });
    expect(res.status).toBe(404);
  });

  it('rejects an inactive tenant with 404', async () => {
    mockTenant.mockResolvedValue({ ...TENANT, is_active: false });
    const res = await post({ tenantId: 'demo', message: 'hi', conversationId: CONVERSATION });
    expect(res.status).toBe(404);
  });

  it('returns 429 when the visitor is rate limited', async () => {
    mockAnonLimit.mockResolvedValue({ limited: true, reason: 'per_ip' });
    const res = await post({ tenantId: 'demo', message: 'hi', conversationId: CONVERSATION });
    expect(res.status).toBe(429);
  });

  it('rejects a message over the cap with 400 before any lookup', async () => {
    const res = await post({
      tenantId: 'demo',
      message: 'x'.repeat(CHAT_MESSAGE_MAX_CHARS + 1),
      conversationId: CONVERSATION,
    });
    expect(res.status).toBe(400);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it('rejects a non-string body field with 400', async () => {
    const res = await post({ tenantId: 42, message: 'hi', conversationId: CONVERSATION });
    expect(res.status).toBe(400);
  });

  it('passes a valid anonymous message, limited per tenant and scope', async () => {
    const res = await post({ tenantId: 'demo', message: 'hi', conversationId: CONVERSATION });
    expect(res.status).toBe(200);
    expect(mockAnonLimit).toHaveBeenCalledWith(TENANT.id, 'unknown', 'chat-send-anon');
  });

  it('passes a signed-in sender with the per-user limit', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    const res = await post({ tenantId: 'demo', message: 'hi', conversationId: CONVERSATION });
    expect(res.status).toBe(200);
    expect(mockUserLimit).toHaveBeenCalledWith('user-1', 'chat-send-anon');
    expect(mockAnonLimit).not.toHaveBeenCalled();
  });
});
