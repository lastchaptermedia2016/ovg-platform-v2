import { describe, expect, it } from 'vitest';
import { safeNextPath } from '../safe-next-path';

describe('safeNextPath', () => {
  it('keeps a same-site path with its query', () => {
    expect(safeNextPath('/onboarding?plan=growth', '/reseller')).toBe('/onboarding?plan=growth');
  });

  it.each([
    ['missing', null],
    ['empty', ''],
    ['absolute URL', 'https://evil.example/'],
    ['protocol-relative', '//evil.example'],
    ['backslash host', '/\\evil.example'],
    ['tab trick', '/\t/evil.example'],
    ['relative path', 'onboarding'],
  ])('falls back for %s', (_label, value) => {
    expect(safeNextPath(value, '/reseller')).toBe('/reseller');
  });
});
