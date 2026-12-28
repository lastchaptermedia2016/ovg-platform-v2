import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: {} }));

import { PLATFORM_BRAND, brandName } from '@/config/platform-brand';
import { COUNTRY_CODES, countryHint, countryOptions, defaultSignupCountry, isCountryCode, normalizeCountry } from '../countries';
import { platformSelfServeBrand, selfServeBrandFromReseller } from '../direct-brand';

describe('self-serve brand', () => {
  it('uses the platform brand when there is no direct reseller', () => {
    expect(selfServeBrandFromReseller(null)).toEqual(platformSelfServeBrand());
    expect(platformSelfServeBrand().name).toBe(brandName());
  });

  it("shows the platform's mark, which needs no light plate behind it", () => {
    expect(platformSelfServeBrand().logo).toEqual({
      src: PLATFORM_BRAND.logo.mark.src,
      alt: PLATFORM_BRAND.logo.alt,
      remote: false,
    });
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
    expect(brand.logo).toMatchObject({ src: PLATFORM_BRAND.logo.mark.src, remote: false, alt: 'Acme Voice' });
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

  it("preselects the visitor's connection country first", () => {
    expect(defaultSignupCountry({ ipCountry: 'us', checkoutCountries: ['ZA'] })).toBe('US');
    expect(defaultSignupCountry({ ipCountry: 'ZA', checkoutCountries: ['ZA'] })).toBe('ZA');
  });

  it('falls back to the first checkout country, never to the browser language', () => {
    expect(defaultSignupCountry({ ipCountry: null, checkoutCountries: ['ZA'] })).toBe('ZA');
    // Vercel sends XX (or nothing) when it cannot place the connection.
    expect(defaultSignupCountry({ ipCountry: 'XX', checkoutCountries: ['za', 'NA'] })).toBe('ZA');
    expect(defaultSignupCountry({ ipCountry: undefined, checkoutCountries: ['??', 'NA'] })).toBe('NA');
  });

  it('leaves the choice to the visitor when nothing is known', () => {
    expect(defaultSignupCountry({ ipCountry: null, checkoutCountries: [] })).toBe('');
  });

  it('normalises only listed codes', () => {
    expect(normalizeCountry(' za ')).toBe('ZA');
    expect(normalizeCountry('XX')).toBeNull();
    expect(normalizeCountry(null)).toBeNull();
  });

  it('says where card payments are open', () => {
    expect(countryHint(['South Africa'])).toBe(
      'This sets the currency your plan is billed in. Card payments are open in South Africa for now.',
    );
    expect(countryHint(['South Africa', 'Namibia'])).toContain('South Africa and Namibia');
    expect(countryHint([])).toBe('This sets the currency your plan is billed in.');
  });
});
