import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: {} }));

import { PLATFORM_BRAND, brandName } from '@/config/platform-brand';
import { COUNTRY_CODES, countryFromLocale, countryOptions, isCountryCode } from '../countries';
import { platformSelfServeBrand, selfServeBrandFromReseller } from '../direct-brand';

describe('self-serve brand', () => {
  it('uses the platform brand when there is no direct reseller', () => {
    expect(selfServeBrandFromReseller(null)).toEqual(platformSelfServeBrand());
    expect(platformSelfServeBrand().name).toBe(brandName());
  });

  it("takes the direct reseller's name, colour and logo", () => {
    const brand = selfServeBrandFromReseller({
      name: 'Acme Voice',
      logo_url: 'https://cdn.example/logo.png',
      branding_colors: { primary: '#AA8E5F' },
      branding: null,
    });
    expect(brand.name).toBe('Acme Voice');
    expect(brand.accentColor).toBe('#aa8e5f');
    expect(brand.logo).toMatchObject({ src: 'https://cdn.example/logo.png', remote: true });
  });

  it('fills gaps from the platform brand', () => {
    const brand = selfServeBrandFromReseller({ name: 'Acme Voice', logo_url: 'http://insecure/logo.png', branding_colors: null, branding: null });
    expect(brand.accentColor).toBe(PLATFORM_BRAND.colors.accent);
    expect(brand.logo).toMatchObject({ src: PLATFORM_BRAND.logo.src, remote: false, alt: 'Acme Voice' });
  });
});

describe('countries', () => {
  it('lists every ISO country once, with ZA and US', () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(isCountryCode('za')).toBe(true);
    expect(isCountryCode('US')).toBe(true);
    expect(isCountryCode('XX')).toBe(false);
  });

  it('names and sorts the list', () => {
    const options = countryOptions('en');
    expect(options).toHaveLength(COUNTRY_CODES.length);
    expect(options.find((o) => o.code === 'ZA')?.name).toBe('South Africa');
  });

  it('preselects only a country the locale names', () => {
    expect(countryFromLocale('en-ZA')).toBe('ZA');
    expect(countryFromLocale('en')).toBeNull();
    expect(countryFromLocale('not a locale')).toBeNull();
  });
});
