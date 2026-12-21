// Contract for the shared voice/chat access gate.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { gateAiRoute, gateSignedInAiRoute, clientIp } from '../ai-route-gate';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { getTenantBySlug, type Tenant } from '@/core/tenant/db';
import { isAnonRateLimited, isUserRateLimited } from '@/lib/rate-limit/tenant-rate-limit';

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: {} }));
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

const TENANT: Tenant = {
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

function req(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/ai/speech', { method: 'POST', headers });
}

function anon() {
  mockAuth.mockResolvedValue({ user: null, userId: null, email: null, error: new Error('Unauthorized') });
}

beforeEach(() => {
  vi.clearAllMocks();
  anon();
  mockTenant.mockResolvedValue(TENANT);
  mockAnonLimit.mockResolvedValue({ limited: false });
  mockUserLimit.mockResolvedValue({ limited: false });
});

describe('gateAiRoute: signed-in callers', () => {
  beforeEach(() => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
  });

  it('admits a session without a tenant and limits per user and scope', async () => {
    const result = await gateAiRoute(req(), { scope: 'tts', tenantIdentifier: undefined });
    expect(result).toEqual({ ok: true, caller: { kind: 'user', userId: 'user-1' } });
    expect(mockUserLimit).toHaveBeenCalledWith('user-1', 'tts');
    expect(mockTenant).not.toHaveBeenCalled();
    expect(mockAnonLimit).not.toHaveBeenCalled();
  });

  it('returns 429 when the user limit is exceeded', async () => {
    mockUserLimit.mockResolvedValue({ limited: true, reason: 'per_user' });
    const result = await gateAiRoute(req(), { scope: 'stt', tenantIdentifier: undefined });
    expect(result).toMatchObject({ ok: false, status: 429 });
  });
});

describe('gateAiRoute: anonymous callers', () => {
  it('returns 400 without a tenant identifier', async () => {
    const result = await gateAiRoute(req(), { scope: 'tts', tenantIdentifier: undefined });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(mockTenant).not.toHaveBeenCalled();
  });

  it('returns 400 for an identifier no tenant can have', async () => {
    const result = await gateAiRoute(req(), { scope: 'tts', tenantIdentifier: "x');alert(1)//" });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(mockTenant).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown tenant', async () => {
    mockTenant.mockResolvedValue(null);
    const result = await gateAiRoute(req(), { scope: 'tts', tenantIdentifier: 'nobody' });
    expect(result).toMatchObject({ ok: false, status: 404 });
    expect(mockAnonLimit).not.toHaveBeenCalled();
  });

  it('returns 404 for an inactive tenant', async () => {
    mockTenant.mockResolvedValue({ ...TENANT, is_active: false });
    const result = await gateAiRoute(req(), { scope: 'tts', tenantIdentifier: 'levers-and-locks' });
    expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it('returns 429 when the anon limiter trips', async () => {
    mockAnonLimit.mockResolvedValue({ limited: true, reason: 'per_ip' });
    const result = await gateAiRoute(req(), { scope: 'tts', tenantIdentifier: 'levers-and-locks' });
    expect(result).toMatchObject({ ok: false, status: 429 });
  });

  it('admits an active tenant and limits on its internal id, the caller IP and the scope', async () => {
    const result = await gateAiRoute(req({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }), {
      scope: 'chat-voice',
      tenantIdentifier: 'levers-and-locks',
    });
    expect(result).toEqual({ ok: true, caller: { kind: 'anon', tenant: TENANT } });
    expect(mockAnonLimit).toHaveBeenCalledWith(TENANT.id, '203.0.113.9', 'chat-voice');
  });
});

describe('clientIp', () => {
  it('falls back to x-real-ip, then unknown', () => {
    expect(clientIp(req({ 'x-real-ip': '198.51.100.4' }))).toBe('198.51.100.4');
    expect(clientIp(req())).toBe('unknown');
  });
});

describe('gateSignedInAiRoute: console-only AI routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUserLimit.mockResolvedValue({ limited: false });
  });

  it('refuses a caller with no session (401) without touching the limiter', async () => {
    anon();
    expect(await gateSignedInAiRoute('ai-generate-response')).toEqual({
      ok: false,
      status: 401,
      error: 'Unauthorized',
    });
    expect(mockUserLimit).not.toHaveBeenCalled();
    expect(mockTenant).not.toHaveBeenCalled();
  });

  it('limits a signed-in user per scope (429)', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    mockUserLimit.mockResolvedValue({ limited: true, reason: 'per_user' });
    const result = await gateSignedInAiRoute('ai-sync-brand');
    expect(result).toMatchObject({ ok: false, status: 429 });
    expect(mockUserLimit).toHaveBeenCalledWith('user-1', 'ai-sync-brand');
  });

  it('admits a signed-in user under the limit', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    expect(await gateSignedInAiRoute('ai-apply-vibe')).toEqual({ ok: true, userId: 'user-1' });
  });
});
