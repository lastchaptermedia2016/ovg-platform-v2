// Access, limit and size gates on /api/chat/voice (the AI pipeline is mocked).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { getTenantBySlug } from '@/core/tenant/db';
import { isAnonRateLimited, isUserRateLimited } from '@/lib/rate-limit/tenant-rate-limit';
import { processUserMessage } from '@/core/widget/actions/chat';
import { getTenantKnowledgeContext } from '@/lib/reseller/tenant-knowledge-engine';
import { CHAT_MESSAGE_MAX_CHARS } from '@/lib/security/public-ai-limits';

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: {} }));
vi.mock('@/lib/auth/server', () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock('@/core/tenant/db', () => ({ getTenantBySlug: vi.fn() }));
vi.mock('@/lib/rate-limit/tenant-rate-limit', () => ({
  isAnonRateLimited: vi.fn(),
  isUserRateLimited: vi.fn(),
}));
vi.mock('@/core/widget/actions/chat', () => ({ processUserMessage: vi.fn() }));
vi.mock('@/lib/reseller/tenant-knowledge-engine', () => ({ getTenantKnowledgeContext: vi.fn() }));

const mockAuth = vi.mocked(getAuthenticatedUser);
const mockTenant = vi.mocked(getTenantBySlug);
const mockAnonLimit = vi.mocked(isAnonRateLimited);
const mockUserLimit = vi.mocked(isUserRateLimited);
const mockProcess = vi.mocked(processUserMessage);
const mockKnowledge = vi.mocked(getTenantKnowledgeContext);

const TENANT = {
  id: '0b8c1e0e-4c55-4f39-9a3e-5c0f6a1d2b3c',
  tenant_id: 'levers-and-locks',
  name: 'Levers & Locks',
  branding_colors: {},
  show_ovg_branding: false,
  voice_id: null,
  preferred_voice: 'hannah',
  system_prompt: null,
  is_active: true,
};

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/chat/voice', {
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
  mockKnowledge.mockResolvedValue({ contextString: '', items: [], error: null });
  mockProcess.mockImplementation(async function* () {
    yield { type: 'text' as const, content: 'Hello there' };
  });
});

describe('POST /api/chat/voice gate', () => {
  it('rejects an anonymous caller with no tenant (400) without running the model', async () => {
    const res = await post({ message: 'hi' });
    expect(res.status).toBe(400);
    expect(mockProcess).not.toHaveBeenCalled();
  });

  it('rejects an unknown tenant (404)', async () => {
    mockTenant.mockResolvedValue(null);
    const res = await post({ message: 'hi', tenantId: 'nobody' });
    expect(res.status).toBe(404);
    expect(mockProcess).not.toHaveBeenCalled();
  });

  it('returns 429 when rate limited', async () => {
    mockAnonLimit.mockResolvedValue({ limited: true, reason: 'per_tenant' });
    const res = await post({ message: 'hi', tenantId: 'levers-and-locks' });
    expect(res.status).toBe(429);
    expect(mockProcess).not.toHaveBeenCalled();
  });

  it('rejects a message over the cap (400) before any lookup', async () => {
    const res = await post({ message: 'x'.repeat(CHAT_MESSAGE_MAX_CHARS + 1), tenantId: 'levers-and-locks' });
    expect(res.status).toBe(400);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it('rejects an empty message (400)', async () => {
    const res = await post({ message: '   ', tenantId: 'levers-and-locks' });
    expect(res.status).toBe(400);
  });

  it('answers a valid anonymous visitor as the resolved tenant', async () => {
    const res = await post({ message: 'hi', tenantId: 'levers-and-locks' });
    expect(res.status).toBe(200);
    expect((await res.json()).text).toBe('Hello there');
    expect(mockKnowledge).toHaveBeenCalledWith(TENANT.id, {});
    expect(mockProcess).toHaveBeenCalledWith('hi', TENANT.tenant_id, []);
    expect(mockAnonLimit).toHaveBeenCalledWith(TENANT.id, 'unknown', 'chat-voice');
  });

  it('answers a signed-in caller who names a tenant', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    const res = await post({ message: 'hi', tenantId: 'levers-and-locks' });
    expect(res.status).toBe(200);
    expect(mockUserLimit).toHaveBeenCalledWith('user-1', 'chat-voice');
    expect(mockProcess).toHaveBeenCalledWith('hi', TENANT.tenant_id, []);
  });

  it('rejects a signed-in caller with no tenant (400): there is no default tenant', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    const res = await post({ message: 'hi' });
    expect(res.status).toBe(400);
    expect(mockProcess).not.toHaveBeenCalled();
  });
});
