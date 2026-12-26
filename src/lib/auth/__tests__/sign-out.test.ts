import { describe, expect, it, vi } from 'vitest';
import { SIGN_OUT_FAILED, signOutAndLeave, type SignOutAuth } from '@/lib/auth/sign-out';

function auth(result: { error: { message: string } | null } | Error): SignOutAuth & { signOut: ReturnType<typeof vi.fn> } {
  return {
    signOut: vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  };
}

describe('signOutAndLeave', () => {
  it('ends the session on this browser only, then leaves for the sign-in page', async () => {
    const a = auth({ error: null });
    const leave = vi.fn();
    await expect(signOutAndLeave(a, '/client-auth', leave)).resolves.toBeNull();
    expect(a.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(leave).toHaveBeenCalledWith('/client-auth');
  });

  it('stays on the page and says so when Supabase refuses', async () => {
    const leave = vi.fn();
    await expect(signOutAndLeave(auth({ error: { message: 'network' } }), '/auth', leave)).resolves.toBe(SIGN_OUT_FAILED);
    expect(leave).not.toHaveBeenCalled();
  });

  it('stays on the page when the call throws', async () => {
    const leave = vi.fn();
    await expect(signOutAndLeave(auth(new Error('offline')), '/auth', leave)).resolves.toBe(SIGN_OUT_FAILED);
    expect(leave).not.toHaveBeenCalled();
  });

  it('never leaves for another site', async () => {
    const leave = vi.fn();
    await signOutAndLeave(auth({ error: null }), '//evil.example', leave);
    expect(leave).toHaveBeenCalledWith('/');
  });
});
