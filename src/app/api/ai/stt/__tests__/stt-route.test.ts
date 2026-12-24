// src/app/api/ai/stt/__tests__/stt-route.test.ts
//
// Vocabulary-priming contract for the shared STT POST handler in ../route.ts.
// Verifies the Groq `prompt` bias carries our platform + chat-widget brand
// vocabulary (and preserves the reseller client-creation terms) without
// touching reseller-domain code.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { resolveVoiceConfig } from '@/lib/ai/voice-config-resolver';

process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-groq-key';

// ── Groq SDK mock (captures the prompt bias) ─────────────────────────────
let lastGroqPrompt: string | null = null;
let lastGroqArgs: { prompt?: string; temperature?: number; language?: string } = {};
vi.mock('groq-sdk', () => {
  class Groq {
    audio = {
      transcriptions: {
        create: vi.fn().mockImplementation((args: { prompt?: string; temperature?: number; language?: string }) => {
          lastGroqPrompt = typeof args?.prompt === 'string' ? args.prompt : null;
          lastGroqArgs = { prompt: args?.prompt, temperature: args?.temperature, language: args?.language };
          return Promise.resolve({ text: 'open the chat widget' });
        }),
      },
    };
  }
  return { default: Groq, toFile: vi.fn().mockImplementation((blob: Blob) => blob) };
});

// ── Voice-config resolver mock (no Supabase) ─────────────────────────────
vi.mock('@/lib/ai/voice-config-resolver', () => ({
  resolveVoiceConfig: vi.fn().mockResolvedValue({
    apiKey: 'test-groq-key',
    voiceId: 'hannah',
    provider: 'groq',
    tenantName: '',
  }),
}));

// ── Access gate dependencies: an anonymous visitor of an active tenant ──
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: {} }));
// Voice metering: a tenant whose account still has voice time (see
// voice-metering.test.ts for the caps themselves).
vi.mock('@/lib/billing/usage', () => ({
  checkVoiceAllowance: vi.fn().mockResolvedValue({ ok: true, accountId: null, capped: false }),
  meterWidgetVoice: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/billing/usage-alerts', () => ({ scheduleUsageAlert: vi.fn() }));
vi.mock('@/lib/auth/server', () => ({
  getAuthenticatedUser: vi.fn().mockResolvedValue({ user: null, userId: null, email: null, error: null }),
}));
vi.mock('@/core/tenant/db', () => ({
  getTenantBySlug: vi.fn().mockResolvedValue({ id: 'tenant-1-internal', tenant_id: 'tenant-1', is_active: true }),
}));
vi.mock('@/lib/rate-limit/tenant-rate-limit', () => ({
  isAnonRateLimited: vi.fn().mockResolvedValue({ limited: false }),
  isUserRateLimited: vi.fn().mockResolvedValue({ limited: false }),
}));

const mockResolveVoiceConfig = vi.mocked(resolveVoiceConfig);

function formRequest(file: Blob | null): NextRequest {
  const form = new FormData();
  if (file) form.append('file', file, 'rec.wav');
  form.append('tenantId', 'tenant-1');
  return new NextRequest('http://localhost/api/ai/stt', {
    method: 'POST',
    body: form,
  });
}

const okBlob = () => new Blob([new Uint8Array(20_000)], { type: 'audio/wav' });

beforeEach(() => {
  lastGroqPrompt = null;
  lastGroqArgs = {};
  mockResolveVoiceConfig.mockResolvedValue({
    apiKey: 'test-groq-key',
    voiceId: 'hannah',
    provider: 'groq',
    tenantName: '',
  });
});

describe('POST /api/ai/stt — Whisper vocabulary priming', () => {
  it('primes the prompt with platform + chat-widget brand vocabulary', async () => {
    const res = await POST(formRequest(okBlob()));
    expect(res.status).toBe(200);

    const body = (await res.json()) as { text?: string };
    expect(body.text).toBe('open the chat widget');

    expect(lastGroqPrompt).not.toBeNull();
    // Chat-widget / platform anchors.
    expect(lastGroqPrompt).toContain('Lastchapter AI');
    expect(lastGroqPrompt).toContain('Hannah');
    expect(lastGroqPrompt).toContain('chat widget');
    expect(lastGroqPrompt).toContain('AI assistant');
    expect(lastGroqPrompt).toContain('PTT');
    expect(lastGroqPrompt).toContain('Supabase');
    expect(lastGroqPrompt).toContain('Next.js');

    // Anti-hallucination decoding params: greedy (temperature 0.0) + English-pinned.
    expect(lastGroqArgs.temperature).toBe(0);
    expect(lastGroqArgs.language).toBe('en');
  });

  it('puts the tenant\'s own name first, as spelled and as said, so "Levers & Locks" is heard (voice test 2026-12-08: "ebils and locks")', async () => {
    mockResolveVoiceConfig.mockResolvedValue({ apiKey: 'test-groq-key', voiceId: 'hannah', provider: 'groq', tenantName: 'Levers & Locks' });
    const res = await POST(formRequest(okBlob()));
    expect(res.status).toBe(200);
    expect(lastGroqPrompt?.startsWith('Levers & Locks, Levers and Locks, ')).toBe(true);
    expect(lastGroqPrompt).toContain('Lastchapter AI');
  });

  it('without a tenant name, the platform vocabulary as before', async () => {
    mockResolveVoiceConfig.mockResolvedValue({ apiKey: 'test-groq-key', voiceId: 'hannah', provider: 'groq', tenantName: '' });
    await POST(formRequest(okBlob()));
    expect(lastGroqPrompt?.startsWith('Hannah, Lastchapter AI, ')).toBe(true);
  });

  it('preserves the reseller client-creation vocabulary on the shared endpoint', async () => {
    await POST(formRequest(okBlob()));

    expect(lastGroqPrompt).not.toBeNull();
    expect(lastGroqPrompt).toContain('client name');
    expect(lastGroqPrompt).toContain('industry');
    expect(lastGroqPrompt).toContain('website');
  });

  it('rejects micro-recordings with 422 before touching Groq', async () => {
    const tiny = new Blob([new Uint8Array(1_000)], { type: 'audio/wav' });
    const res = await POST(formRequest(tiny));
    expect(res.status).toBe(422);
  });
});
