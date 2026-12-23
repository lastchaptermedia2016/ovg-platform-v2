import { afterEach, describe, expect, it, vi } from 'vitest';
import { turnstileSiteKey } from '../turnstile';

describe('turnstileSiteKey', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reads the public site key', () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', ' 1x00000000000000000000AA ');
    expect(turnstileSiteKey()).toBe('1x00000000000000000000AA');
  });

  it('is null when unset or blank', () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '');
    expect(turnstileSiteKey()).toBeNull();
  });
});
