// Access, limit and size gates on /api/ai/speech (Groq mocked).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST, GET } from '../route';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { getTenantBySlug, type Tenant } from '@/core/tenant/db';
import { isAnonRateLimited, isUserRateLimited } from '@/lib/rate-limit/tenant-rate-limit';
import { resolveVoiceConfig } from '@/lib/ai/voice-config-resolver';
import { checkVoiceAllowance, meterWidgetVoice } from '@/lib/billing/usage';
import { SPEECH_TEXT_MAX_CHARS } from '@/lib/security/public-ai-limits';

process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-groq-key';

const speechCreate = vi.fn();
vi.mock('groq-sdk', () => {
  class Groq {
    audio = { speech: { create: (...args: unknown[]) => speechCreate(...args) } };
  }
  return { default: Groq };
});
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: {} }));
// Voice metering: a tenant whose account still has voice time (see
// voice-metering.test.ts for the caps themselves).
vi.mock('@/lib/billing/usage', () => ({
  checkVoiceAllowance: vi.fn().mockResolvedValue({ ok: true, accountId: null, capped: false }),
  meterWidgetVoice: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/billing/usage-alerts', () => ({ scheduleUsageAlert: vi.fn() }));
vi.mock('@/lib/auth/server', () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock('@/core/tenant/db', () => ({ getTenantBySlug: vi.fn() }));
vi.mock('@/lib/rate-limit/tenant-rate-limit', () => ({
  isAnonRateLimited: vi.fn(),
  isUserRateLimited: vi.fn(),
}));
vi.mock('@/lib/ai/voice-config-resolver', () => ({ resolveVoiceConfig: vi.fn() }));
vi.mock('@/lib/ai/tts-cache', () => ({
  getTtsCache: vi.fn().mockReturnValue(null),
  getTtsCacheKey: vi.fn().mockReturnValue('key'),
  setTtsCache: vi.fn(),
}));
vi.mock('@/lib/ai/wav-header', () => ({ repairWavHeader: (b: Buffer) => b, wavDurationSeconds: () => 0 }));

const mockAuth = vi.mocked(getAuthenticatedUser);
const mockTenant = vi.mocked(getTenantBySlug);
const mockAnonLimit = vi.mocked(isAnonRateLimited);
const mockUserLimit = vi.mocked(isUserRateLimited);
const mockVoiceConfig = vi.mocked(resolveVoiceConfig);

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

function post(body: Record<string, unknown>): Promise<Response> {
  return POST(
    new Request('http://localhost/api/ai/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
  mockVoiceConfig.mockResolvedValue({ apiKey: 'test-groq-key', voiceId: 'hannah', provider: 'groq', tenantName: '' });
  speechCreate.mockResolvedValue({ arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer) });
});

describe('POST /api/ai/speech gate', () => {
  it('rejects an anonymous call with no tenant (400) without calling Groq', async () => {
    const res = await post({ text: 'Hello there', voice: 'hannah' });
    expect(res.status).toBe(400);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(speechCreate).not.toHaveBeenCalled();
  });

  it('rejects an unknown tenant (404)', async () => {
    mockTenant.mockResolvedValue(null);
    const res = await post({ text: 'Hello there', tenantId: 'nobody' });
    expect(res.status).toBe(404);
    expect(speechCreate).not.toHaveBeenCalled();
  });

  it('returns 429 when rate limited', async () => {
    mockAnonLimit.mockResolvedValue({ limited: true, reason: 'per_tenant' });
    const res = await post({ text: 'Hello there', tenantId: 'levers-and-locks' });
    expect(res.status).toBe(429);
    expect(speechCreate).not.toHaveBeenCalled();
  });

  it('rejects oversize text (400) before any lookup', async () => {
    const res = await post({ text: 'a'.repeat(SPEECH_TEXT_MAX_CHARS + 1), tenantId: 'levers-and-locks' });
    expect(res.status).toBe(400);
    expect(mockAuth).not.toHaveBeenCalled();
    expect(speechCreate).not.toHaveBeenCalled();
  });

  it('accepts text exactly at the cap', async () => {
    const res = await post({ text: 'a'.repeat(SPEECH_TEXT_MAX_CHARS), tenantId: 'levers-and-locks' });
    expect(res.status).toBe(200);
  });

  it('rejects a body that is not an object of strings (400)', async () => {
    const res = await post({ text: 42 });
    expect(res.status).toBe(400);
  });

  it('passes a valid anonymous call, scoped to the resolved tenant id', async () => {
    const res = await post({ text: 'Hello there', voice: 'hannah', tenantId: 'levers-and-locks', resellerSlug: 'someone-else' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('audio/wav');
    expect(speechCreate).toHaveBeenCalledTimes(1);
    expect(mockVoiceConfig).toHaveBeenCalledWith({ tenantId: TENANT.id, resellerSlug: undefined });
    expect(mockAnonLimit).toHaveBeenCalledWith(TENANT.id, 'unknown', 'tts');
  });

  it('passes a signed-in call with no tenant, as today', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    const res = await post({ text: 'Hello there', voice: 'hannah', resellerSlug: 'lcm' });
    expect(res.status).toBe(200);
    expect(mockUserLimit).toHaveBeenCalledWith('user-1', 'tts');
    expect(mockVoiceConfig).toHaveBeenCalledWith({ tenantId: undefined, resellerSlug: 'lcm' });
  });

  it('returns 429 for a signed-in user over the per-user limit', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    mockUserLimit.mockResolvedValue({ limited: true, reason: 'per_user' });
    const res = await post({ text: 'Hello there' });
    expect(res.status).toBe(429);
  });
});

describe('GET /api/ai/speech gate', () => {
  it('applies the same gate to query-string requests', async () => {
    const res = await GET(new Request('http://localhost/api/ai/speech?text=Hello'));
    expect(res.status).toBe(400);
    const ok = await GET(new Request('http://localhost/api/ai/speech?text=Hello&tenantId=levers-and-locks'));
    expect(ok.status).toBe(200);
  });
});

describe('POST /api/ai/speech voice caps', () => {
  it('turns voice off (403 voice_off) before synthesis when the account has no voice time left', async () => {
    vi.mocked(checkVoiceAllowance).mockResolvedValueOnce({ ok: false, accountId: 'account-1' });
    const res = await post({ text: 'Hello there', voice: 'hannah', tenantId: 'levers-and-locks' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ mode: 'voice_off' });
    expect(speechCreate).not.toHaveBeenCalled();
  });

  it('meters a synthesised reply: its characters as cost and its seconds against the account', async () => {
    vi.mocked(checkVoiceAllowance).mockResolvedValueOnce({ ok: true, accountId: 'account-1', capped: true });
    const res = await post({ text: 'Hello there', voice: 'hannah', tenantId: 'levers-and-locks' });
    expect(res.status).toBe(200);
    expect(vi.mocked(meterWidgetVoice)).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT.id,
        accountId: 'account-1',
        cost: expect.objectContaining({ ttsCharacters: 'Hello there'.length }),
      }),
    );
  });
});
