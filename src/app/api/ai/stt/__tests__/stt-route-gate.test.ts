// Access, limit and size gates on /api/ai/stt (Groq mocked).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from '../route';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { getTenantBySlug, type Tenant } from '@/core/tenant/db';
import { isAnonRateLimited, isUserRateLimited } from '@/lib/rate-limit/tenant-rate-limit';
import { resolveVoiceConfig } from '@/lib/ai/voice-config-resolver';
import { checkVoiceAllowance, meterWidgetVoice } from '@/lib/billing/usage';
import { AUDIO_UPLOAD_MAX_BYTES, MULTIPART_OVERHEAD_BYTES } from '@/lib/security/public-ai-limits';

process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-groq-key';

const transcribe = vi.fn();
vi.mock('groq-sdk', () => {
  class Groq {
    audio = { transcriptions: { create: (...args: unknown[]) => transcribe(...args) } };
  }
  return { default: Groq, toFile: vi.fn().mockImplementation((blob: Blob) => blob) };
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

function upload(bytes: number, fields: Record<string, string> = {}, headers: Record<string, string> = {}): Promise<Response> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }), 'rec.wav');
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return POST(new Request('http://localhost/api/ai/stt', { method: 'POST', body: form, headers }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.mockResolvedValue({ user: null, userId: null, email: null, error: new Error('Unauthorized') });
  mockTenant.mockResolvedValue(TENANT);
  mockAnonLimit.mockResolvedValue({ limited: false });
  mockUserLimit.mockResolvedValue({ limited: false });
  mockVoiceConfig.mockResolvedValue({ apiKey: 'test-groq-key', voiceId: 'hannah', provider: 'groq', tenantName: '' });
  transcribe.mockResolvedValue({ text: 'hello' });
});

describe('POST /api/ai/stt gate', () => {
  it('rejects an anonymous upload with no tenant (400) without calling Groq', async () => {
    const res = await upload(20_000);
    expect(res.status).toBe(400);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('rejects an unknown tenant (404)', async () => {
    mockTenant.mockResolvedValue(null);
    const res = await upload(20_000, { tenantId: 'nobody' });
    expect(res.status).toBe(404);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('returns 429 when rate limited', async () => {
    mockAnonLimit.mockResolvedValue({ limited: true, reason: 'per_ip' });
    const res = await upload(20_000, { tenantId: 'levers-and-locks' });
    expect(res.status).toBe(429);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('rejects audio over the cap (400) before any lookup', async () => {
    const res = await upload(AUDIO_UPLOAD_MAX_BYTES + 1, { tenantId: 'levers-and-locks' });
    expect(res.status).toBe(400);
    expect(mockAuth).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('rejects by declared Content-Length before parsing the body', async () => {
    const res = await upload(20_000, { tenantId: 'levers-and-locks' }, {
      'content-length': String(AUDIO_UPLOAD_MAX_BYTES + MULTIPART_OVERHEAD_BYTES + 1),
    });
    expect(res.status).toBe(400);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('passes a valid anonymous upload, scoped to the resolved tenant id', async () => {
    const res = await upload(20_000, { tenantId: 'levers-and-locks', resellerSlug: 'someone-else' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'hello' });
    expect(mockVoiceConfig).toHaveBeenCalledWith({ tenantId: TENANT.id });
    expect(mockAnonLimit).toHaveBeenCalledWith(TENANT.id, 'unknown', 'stt');
  });

  it('passes a signed-in upload with no tenant, as today', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    const res = await upload(20_000, { resellerSlug: 'lcm' });
    expect(res.status).toBe(200);
    expect(mockUserLimit).toHaveBeenCalledWith('user-1', 'stt');
    expect(mockVoiceConfig).toHaveBeenCalledWith({ tenantId: undefined, resellerSlug: 'lcm' });
  });
});

describe('POST /api/ai/stt voice caps', () => {
  it('turns voice off (403 voice_off) before Whisper when the account has no voice time left', async () => {
    vi.mocked(checkVoiceAllowance).mockResolvedValueOnce({ ok: false, accountId: 'account-1' });
    const res = await upload(20_000, { tenantId: 'levers-and-locks' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ mode: 'voice_off' });
    expect(transcribe).not.toHaveBeenCalled();
    expect(vi.mocked(meterWidgetVoice)).not.toHaveBeenCalled();
  });

  it('meters the seconds Whisper heard for an anonymous visitor', async () => {
    vi.mocked(checkVoiceAllowance).mockResolvedValueOnce({ ok: true, accountId: 'account-1', capped: true });
    transcribe.mockResolvedValueOnce({ text: 'hello', duration: 3.4 });
    const res = await upload(20_000, { tenantId: 'levers-and-locks' });
    expect(res.status).toBe(200);
    expect(vi.mocked(meterWidgetVoice)).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT.id, accountId: 'account-1', seconds: 3.4 }),
    );
  });

  it('does not meter a signed-in console user', async () => {
    mockAuth.mockResolvedValue({ user: null, userId: 'user-1', email: 'a@b.co', error: null });
    await upload(20_000, { resellerSlug: 'lcm' });
    expect(vi.mocked(checkVoiceAllowance)).not.toHaveBeenCalled();
    expect(vi.mocked(meterWidgetVoice)).not.toHaveBeenCalled();
  });
});
