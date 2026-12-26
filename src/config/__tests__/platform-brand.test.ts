import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isValidHexColor } from '@/lib/colors';
import { PLATFORM_BRAND, assistantName, brandName, mailtoHref, platformWordmarkParts, whatsappHref } from '../platform-brand';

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

  it('names the built-in assistant with a person name, not a brand', () => {
    expect(assistantName()).toBe('Hannah');
    expect(assistantName()).not.toMatch(/zeeder|pierre|omniverge|ovg|lastchapter/i);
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

  it('holds contact details in a usable form', () => {
    const { email, whatsapp } = PLATFORM_BRAND.contact;
    if (email) expect(email).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
    if (whatsapp) {
      expect(whatsapp.e164).toMatch(/^\+[1-9]\d{7,14}$/);
      // The shown number must be the same number as the one dialled.
      expect(`+${whatsapp.display.replace(/\D/g, '')}`).toBe(whatsapp.e164);
    }
  });
});

describe('contact links', () => {
  it('builds a WhatsApp link from digits only', () => {
    const phone = { e164: '+27760330046', display: '+27 76 033 0046' };
    expect(whatsappHref(phone)).toBe('https://wa.me/27760330046');
    expect(whatsappHref(phone, 'Hi there')).toBe('https://wa.me/27760330046?text=Hi%20there');
  });

  it('builds a mailto link with an encoded subject', () => {
    expect(mailtoHref('a@b.co')).toBe('mailto:a@b.co');
    expect(mailtoHref('a@b.co', 'Website enquiry')).toBe('mailto:a@b.co?subject=Website%20enquiry');
  });
});

describe('platformWordmarkParts', () => {
  it("splits the platform's own name into its wordmark, whatever the spacing or case", () => {
    expect(platformWordmarkParts('Lastchapter AI')).toEqual(PLATFORM_BRAND.wordmark);
    expect(platformWordmarkParts('  lastchapter   ai ')).toEqual(PLATFORM_BRAND.wordmark);
  });

  it("leaves a reseller's own name alone", () => {
    expect(platformWordmarkParts('Acme Digital')).toBeNull();
    expect(platformWordmarkParts('Lastchapter AI Partners')).toBeNull();
    expect(platformWordmarkParts('')).toBeNull();
  });
});
