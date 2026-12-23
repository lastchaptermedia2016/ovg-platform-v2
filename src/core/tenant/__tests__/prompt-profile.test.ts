// Contract for the tenant prompt profile loader: it reports failures instead
// of returning nothing, so a reply is never built as a nameless "your business".
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  TENANT_PROMPT_PROFILE_COLUMNS,
  describeTenantPromptProfileFailure,
  loadTenantPromptProfile,
} from '../prompt-profile';

const TENANT_ID = '0b8c1e0e-4c55-4f39-9a3e-5c0f6a1d2b3c';

function client(result: Promise<{ data: unknown; error: unknown }>) {
  const chain = {
    from: vi.fn(),
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(() => result),
  };
  chain.from.mockReturnValue(chain);
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  return { chain, supabase: chain as unknown as SupabaseClient };
}

const ROW = {
  id: TENANT_ID,
  tenant_id: 'levers-and-locks',
  name: 'Levers & Locks',
  branding_colors: { primary: '#112233' },
  system_prompt: null,
  preferred_voice: 'hannah',
  voice_id: null,
  pricing_tier_key: 'standard',
  show_ovg_branding: false,
  widget_config: { branding: {} },
};

describe('loadTenantPromptProfile', () => {
  it('reads the shared column list by internal id', async () => {
    const { chain, supabase } = client(Promise.resolve({ data: ROW, error: null }));
    const result = await loadTenantPromptProfile(supabase, TENANT_ID);
    expect(chain.from).toHaveBeenCalledWith('tenants');
    expect(chain.select).toHaveBeenCalledWith(TENANT_PROMPT_PROFILE_COLUMNS);
    expect(chain.eq).toHaveBeenCalledWith('id', TENANT_ID);
    expect(result).toEqual({ ok: true, profile: ROW });
  });

  it('embeds the reseller name as the provider the assistant may credit', async () => {
    expect(TENANT_PROMPT_PROFILE_COLUMNS).toContain('provider:resellers!tenants_reseller_id_fkey(name)');
    const { supabase } = client(
      Promise.resolve({ data: { ...ROW, provider: { name: 'Acme Digital' } }, error: null }),
    );
    const result = await loadTenantPromptProfile(supabase, TENANT_ID);
    expect(result.ok && result.profile.provider).toEqual({ name: 'Acme Digital' });
  });

  it('reads an unreadable provider row as null rather than failing the profile', async () => {
    const { supabase } = client(Promise.resolve({ data: { ...ROW, provider: 'oops' }, error: null }));
    const result = await loadTenantPromptProfile(supabase, TENANT_ID);
    expect(result.ok && result.profile.provider).toBeNull();
  });

  it('names preferred_voice among the columns the prompt needs', () => {
    expect(TENANT_PROMPT_PROFILE_COLUMNS.split(',').map((c) => c.trim())).toContain('preferred_voice');
  });

  it('reports a failed query with its Postgres code (e.g. a missing column)', async () => {
    const { supabase } = client(
      Promise.resolve({
        data: null,
        error: { code: '42703', message: 'column tenants.preferred_voice does not exist' },
      }),
    );
    const result = await loadTenantPromptProfile(supabase, TENANT_ID);
    expect(result).toEqual({
      ok: false,
      reason: 'query_failed',
      code: '42703',
      message: 'column tenants.preferred_voice does not exist',
    });
    if (result.ok) throw new Error('expected a failure');
    expect(describeTenantPromptProfileFailure(result)).toBe(
      'query failed (42703): column tenants.preferred_voice does not exist',
    );
  });

  it('reports a thrown transport error as a failed query', async () => {
    const { supabase } = client(Promise.reject(new Error('fetch failed')));
    expect(await loadTenantPromptProfile(supabase, TENANT_ID)).toEqual({
      ok: false,
      reason: 'query_failed',
      code: null,
      message: 'fetch failed',
    });
  });

  it('reports a missing row', async () => {
    const { supabase } = client(Promise.resolve({ data: null, error: null }));
    expect(await loadTenantPromptProfile(supabase, TENANT_ID)).toEqual({ ok: false, reason: 'not_found' });
  });

  it('rejects a row without a business name', async () => {
    const { supabase } = client(Promise.resolve({ data: { ...ROW, name: null }, error: null }));
    const result = await loadTenantPromptProfile(supabase, TENANT_ID);
    expect(result).toMatchObject({ ok: false, reason: 'invalid_row' });
  });

  it('parses JSONB stored as a string and drops unreadable JSON', async () => {
    const { supabase } = client(
      Promise.resolve({
        data: { ...ROW, branding_colors: '{"primary":"#abcdef"}', widget_config: '{not json' },
        error: null,
      }),
    );
    const result = await loadTenantPromptProfile(supabase, TENANT_ID);
    expect(result.ok && result.profile.branding_colors).toEqual({ primary: '#abcdef' });
    expect(result.ok && result.profile.widget_config).toBeNull();
  });
});
