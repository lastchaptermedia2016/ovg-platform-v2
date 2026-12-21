// The console-only AI routes refuse callers with no session before any model
// call or database read, and stop a signed-in user over their per-scope limit.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { isUserRateLimited } from '@/lib/rate-limit/tenant-rate-limit';
import { createClient } from '@/lib/supabase/server';

const groqConstructed = vi.fn();

vi.mock('groq-sdk', () => ({
  default: class Groq {
    constructor() {
      groqConstructed();
    }
  },
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: {} }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/auth/server', () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock('@/core/tenant/db', () => ({ getTenantBySlug: vi.fn() }));
vi.mock('@/lib/rate-limit/tenant-rate-limit', () => ({
  isAnonRateLimited: vi.fn(),
  isUserRateLimited: vi.fn(),
}));
vi.mock('@/lib/services/automotive', () => ({
  mockNaTISLookup: vi.fn(),
  saveVehicle: vi.fn(),
  buildVehicleRecord: vi.fn(),
}));
vi.mock('@/lib/ai/apply-vibe', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/apply-vibe')>('@/lib/ai/apply-vibe');
  return { ...actual, applyVibe: vi.fn() };
});

const mockAuth = vi.mocked(getAuthenticatedUser);
const mockUserLimit = vi.mocked(isUserRateLimited);
const mockServerClient = vi.mocked(createClient);

type Handler = (request: NextRequest) => Promise<Response>;

const ROUTES: Array<{ path: string; method: 'POST' | 'PUT'; scope: string; load: () => Promise<Handler> }> = [
  { path: 'generate-response', method: 'POST', scope: 'ai-generate-response', load: async () => (await import('../generate-response/route')).POST },
  { path: 'extract-client-info', method: 'POST', scope: 'ai-extract-client-info', load: async () => (await import('../extract-client-info/route')).POST },
  { path: 'sync-brand', method: 'POST', scope: 'ai-sync-brand', load: async () => (await import('../sync-brand/route')).POST },
  { path: 'apply-vibe', method: 'POST', scope: 'ai-apply-vibe', load: async () => (await import('../apply-vibe/route')).POST },
  { path: 'voice-design', method: 'POST', scope: 'ai-voice-design', load: async () => (await import('../voice-design/route')).POST },
  { path: 'automotive', method: 'POST', scope: 'ai-automotive', load: async () => (await import('../automotive/route')).POST },
  { path: 'automotive', method: 'PUT', scope: 'ai-automotive', load: async () => (await import('../automotive/route')).PUT },
];

function call(handler: Handler, path: string, method: string): Promise<Response> {
  return handler(
    new NextRequest(`http://localhost/api/ai/${path}`, {
      method,
      body: JSON.stringify({ tenantId: 't', text: 'x', context: {}, field: 'name', value: 'x' }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.GROQ_API_KEY = 'test-key';
  mockUserLimit.mockResolvedValue({ limited: false });
});

describe.each(ROUTES)('$method /api/ai/$path', ({ path, method, scope, load }) => {
  it('refuses a caller with no session (401) before any model call or read', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: null, email: null, error: new Error('Unauthorized') });
    const res = await call(await load(), path, method);
    expect(res.status).toBe(401);
    expect(groqConstructed).not.toHaveBeenCalled();
    expect(mockServerClient).not.toHaveBeenCalled();
  });

  it('stops a signed-in user over the limit (429)', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    mockUserLimit.mockResolvedValue({ limited: true, reason: 'per_user' });
    const res = await call(await load(), path, method);
    expect(res.status).toBe(429);
    expect(mockUserLimit).toHaveBeenCalledWith('user-1', scope);
    expect(groqConstructed).not.toHaveBeenCalled();
  });
});
