// The auth callback saves a Google sign-up's ticked terms box (Supabase mocked).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL_VERSION } from '@/config/legal/owner';

const exchangeCodeForSession = vi.fn();
const updateUser = vi.fn();
vi.mock('@/lib/supabase', () => ({
  createClient: vi.fn(async () => ({ auth: { exchangeCodeForSession, updateUser } })),
}));

const { GET } = await import('../route');

function callback(params: Record<string, string>): Promise<Response> {
  const url = new URL('https://app.example/api/auth/callback');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return GET(new Request(url));
}

function signedIn(metadata: Record<string, unknown>) {
  exchangeCodeForSession.mockResolvedValue({ data: { user: { id: 'u1', user_metadata: metadata } }, error: null });
}

describe('auth callback terms agreement', () => {
  beforeEach(() => {
    exchangeCodeForSession.mockReset();
    updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
  });

  it('saves the agreement for a Google sign-up that ticked the box', async () => {
    signedIn({ full_name: 'New Customer' });
    const response = await callback({ code: 'c', next: '/onboarding', terms: LEGAL_VERSION });
    expect(updateUser).toHaveBeenCalledTimes(1);
    const data = updateUser.mock.calls[0][0].data;
    expect(data.terms_version).toBe(LEGAL_VERSION);
    expect(Number.isNaN(Date.parse(data.terms_accepted_at))).toBe(false);
    expect(new URL(response.headers.get('location')!).pathname).toBe('/onboarding');
  });

  it('keeps an agreement already saved', async () => {
    signedIn({ terms_accepted_at: '2026-12-20T08:00:00.000Z', terms_version: LEGAL_VERSION });
    await callback({ code: 'c', next: '/onboarding', terms: LEGAL_VERSION });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('saves nothing without the current version', async () => {
    signedIn({});
    await callback({ code: 'c', next: '/onboarding' });
    await callback({ code: 'c', next: '/onboarding', terms: '2020-01-01' });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('still signs the visitor in when saving fails', async () => {
    signedIn({});
    updateUser.mockResolvedValue({ data: {}, error: { message: 'boom' } });
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await callback({ code: 'c', next: '/onboarding', terms: LEGAL_VERSION });
    expect(new URL(response.headers.get('location')!).pathname).toBe('/onboarding');
    errorLog.mockRestore();
  });

  it('saves nothing when the sign-in fails', async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { user: null }, error: { message: 'bad code' } });
    const response = await callback({ code: 'c', next: '/onboarding', terms: LEGAL_VERSION });
    expect(updateUser).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toContain('auth-callback-failed');
  });
});
