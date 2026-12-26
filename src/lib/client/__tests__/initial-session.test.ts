import { describe, expect, it } from 'vitest';
import { parseInitialSession } from '../initial-session';

describe('parseInitialSession', () => {
  it('reads the tenant and user the dashboard layout embeds', () => {
    expect(parseInitialSession(JSON.stringify({ tenantId: 't1', user: { id: 'u1', email: 'a@b.co' } }))).toEqual({
      tenantId: 't1',
      access_token: null,
      user: { id: 'u1', email: 'a@b.co' },
    });
  });

  it('returns null for a missing or malformed snapshot', () => {
    expect(parseInitialSession(null)).toBeNull();
    expect(parseInitialSession('')).toBeNull();
    expect(parseInitialSession('{not json')).toBeNull();
    expect(parseInitialSession('42')).toBeNull();
  });

  it('treats an empty tenant id as none', () => {
    expect(parseInitialSession(JSON.stringify({ tenantId: '' }))?.tenantId).toBeNull();
  });
});
