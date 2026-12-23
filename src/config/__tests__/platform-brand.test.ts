import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isValidHexColor } from '@/lib/colors';
import { PLATFORM_BRAND, brandName } from '../platform-brand';

const PUBLIC_DIR = join(process.cwd(), 'public');

/** Reads width and height from a PNG file's IHDR chunk. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('PLATFORM_BRAND', () => {
  it('builds the business name from the wordmark', () => {
    expect(brandName()).toBe('Lastchapter AI');
  });

  it('holds valid hex colours', () => {
    for (const color of Object.values(PLATFORM_BRAND.colors)) {
      expect(isValidHexColor(color)).toBe(true);
    }
  });

  it('points at a logo file that exists with the declared size', () => {
    const { logo } = PLATFORM_BRAND;
    expect(logo.src.startsWith('/')).toBe(true);
    const file = join(PUBLIC_DIR, logo.src);
    expect(existsSync(file)).toBe(true);
    if (logo.src.endsWith('.png')) {
      expect(pngSize(file)).toEqual({ width: logo.width, height: logo.height });
    }
  });

  it('uses site-relative routes so a domain change needs no edit', () => {
    for (const route of Object.values(PLATFORM_BRAND.routes)) {
      expect(route).toMatch(/^\/[a-z0-9-/]*$/);
    }
  });
});
