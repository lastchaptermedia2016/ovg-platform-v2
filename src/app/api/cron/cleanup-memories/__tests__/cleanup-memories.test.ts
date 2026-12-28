// The daily visitor-notes cleanup: its schedule, secret and database call.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VISITOR_NOTE_RETENTION_DAYS } from '@/config/legal/owner';
import { privacyPolicy } from '@/config/legal/privacy';

const rpc = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => rpc(...args) } }));

const { GET } = await import('../route');

const ROOT = process.cwd();
const MIGRATION = 'supabase/migrations/20261228120000_visitor_memory_cleanup.sql';

function run(authorization?: string) {
  const headers: Record<string, string> = authorization ? { authorization } : {};
  return GET(new NextRequest('https://app.example/api/cron/cleanup-memories', { headers }));
}

describe('cleanup-memories cron', () => {
  const saved = process.env.CRON_SECRET;
  beforeEach(() => {
    process.env.CRON_SECRET = 'test-cron-secret';
    rpc.mockReset();
  });
  afterEach(() => {
    process.env.CRON_SECRET = saved;
  });

  it('refuses a call without the secret', async () => {
    expect((await run()).status).toBe(401);
    expect((await run('Bearer wrong')).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('deletes with the retention the privacy policy states', async () => {
    rpc.mockResolvedValue({ data: 2, error: null });
    const response = await run('Bearer test-cron-secret');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: 2, retentionDays: VISITOR_NOTE_RETENTION_DAYS });
    expect(rpc).toHaveBeenCalledWith('cleanup_expired_visitor_memories', {
      p_retention_days: VISITOR_NOTE_RETENTION_DAYS,
    });
  });

  it('reports a failed cleanup', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'function missing' } });
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run('Bearer test-cron-secret')).status).toBe(500);
    errorLog.mockRestore();
  });

  it('is scheduled daily in vercel.json', () => {
    const config = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')) as {
      crons?: Array<{ path: string; schedule: string }>;
    };
    const cron = config.crons?.find((entry) => entry.path === '/api/cron/cleanup-memories');
    expect(cron?.schedule).toMatch(/^\d+ \d+ \* \* \*$/);
  });

  it('has a server-only database function behind it', () => {
    const sql = readFileSync(join(ROOT, MIGRATION), 'utf8');
    expect(sql).toMatch(/create or replace function public\.cleanup_expired_visitor_memories\(/i);
    expect(sql).toMatch(/security definer/i);
    expect(sql).toMatch(/revoke execute on function public\.cleanup_expired_visitor_memories\(integer\)\s+from public, anon, authenticated/i);
    expect(sql).toMatch(/grant execute on function public\.cleanup_expired_visitor_memories\(integer\)\s+to service_role/i);
  });

  it('keeps the policy wording in step with the retention', () => {
    const text = JSON.stringify(privacyPolicy());
    expect(VISITOR_NOTE_RETENTION_DAYS).toBe(365);
    expect(text).toContain('12 months');
  });
});
