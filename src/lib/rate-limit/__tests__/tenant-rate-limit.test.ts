// Key shapes and limits of the Supabase-backed limiter.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isAnonRateLimited,
  isUserRateLimited,
  RATE_LIMIT_MAX_PER_IP,
  RATE_LIMIT_MAX_PER_TENANT,
  RATE_LIMIT_MAX_PER_USER,
} from '../tenant-rate-limit';

const rpc = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: { rpc: (...args: unknown[]) => rpc(...args) },
}));

function keysCalled(): string[] {
  return rpc.mock.calls.map((call) => (call[1] as { p_key: string }).p_key);
}

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: [{ exceeded: false, hits: 1 }], error: null });
});

describe('isAnonRateLimited', () => {
  it('keeps the original unscoped keys when no scope is given', async () => {
    await isAnonRateLimited('t1', '1.2.3.4');
    expect(keysCalled()).toEqual(['t:t1|ip:1.2.3.4', 't:t1']);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_max: RATE_LIMIT_MAX_PER_IP });
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_max: RATE_LIMIT_MAX_PER_TENANT });
  });

  it('gives a scoped route its own buckets', async () => {
    await isAnonRateLimited('t1', '1.2.3.4', 'tts');
    expect(keysCalled()).toEqual(['s:tts|t:t1|ip:1.2.3.4', 's:tts|t:t1']);
  });

  it('blocks on the per-IP key before checking the tenant key', async () => {
    rpc.mockResolvedValueOnce({ data: [{ exceeded: true, hits: 16 }], error: null });
    const result = await isAnonRateLimited('t1', '1.2.3.4', 'stt');
    expect(result).toEqual({ limited: true, reason: 'per_ip', hits: 16 });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('fails open on a database error', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect(await isAnonRateLimited('t1', '1.2.3.4', 'tts')).toEqual({ limited: false });
  });
});

describe('isUserRateLimited', () => {
  it('keys on the scope and the auth user id', async () => {
    await isUserRateLimited('user-1', 'chat-voice');
    expect(keysCalled()).toEqual(['s:chat-voice|u:user-1']);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_max: RATE_LIMIT_MAX_PER_USER });
  });

  it('reports per_user when exceeded', async () => {
    rpc.mockResolvedValue({ data: [{ exceeded: true, hits: 61 }], error: null });
    expect(await isUserRateLimited('user-1', 'tts')).toEqual({ limited: true, reason: 'per_user', hits: 61 });
  });
});
