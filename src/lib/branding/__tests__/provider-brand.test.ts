import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { TENANT_PROVIDER_EMBED, providerBorderFromRow, providerBrandFromRow } from '../provider-brand';
import { CONSOLE_BRAND_SELECT, loadClientConsoleBrand } from '@/lib/client/console-brand';

describe('providerBrandFromRow', () => {
  it('builds the reseller brand from the embedded row', () => {
    expect(
      providerBrandFromRow({
        name: ' Acme Digital ',
        logo_url: 'https://cdn.example.com/acme.png',
        branding_colors: { primary: '#AA8E5F' },
        branding: null,
      }),
    ).toEqual({ name: 'Acme Digital', primaryColor: '#aa8e5f', logoUrl: 'https://cdn.example.com/acme.png' });
  });

  it('returns null for a missing, unreadable or nameless row, never a fallback brand', () => {
    expect(providerBrandFromRow(null)).toBeNull();
    expect(providerBrandFromRow(undefined)).toBeNull();
    expect(providerBrandFromRow({ name: '   ' })).toBeNull();
    expect(providerBrandFromRow('oops')).toBeNull();
  });

  it('reads the provider through the tenants -> resellers foreign key', () => {
    expect(TENANT_PROVIDER_EMBED).toBe(
      'provider:resellers!tenants_reseller_id_fkey(name, logo_url, branding_colors, branding)',
    );
  });
});

function client(result: { data: unknown; error: unknown }) {
  const maybeSingle = vi.fn(() => Promise.resolve(result));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { supabase: { from } as unknown as SupabaseClient, from, select, eq };
}

describe('loadClientConsoleBrand', () => {
  it('returns the business name and its reseller as provider', async () => {
    const { supabase, from, select, eq } = client({
      data: { name: 'Levers and Locks', logo: 'https://cdn.example.com/ll.png', provider: { name: 'Acme Digital', logo_url: null, branding_colors: null, branding: null } },
      error: null,
    });
    const brand = await loadClientConsoleBrand(supabase, 't-1');
    expect(from).toHaveBeenCalledWith('tenants');
    expect(select).toHaveBeenCalledWith(CONSOLE_BRAND_SELECT);
    expect(CONSOLE_BRAND_SELECT).toBe(`name, logo:widget_config->branding->>logoUrl, ${TENANT_PROVIDER_EMBED}`);
    expect(eq).toHaveBeenCalledWith('id', 't-1');
    expect(brand).toEqual({
      businessName: 'Levers and Locks',
      businessLogoUrl: 'https://cdn.example.com/ll.png',
      provider: { name: 'Acme Digital', primaryColor: null, logoUrl: null },
      panelBorder: null,
    });
  });

  it('shows no brand when the lookup fails', async () => {
    const { supabase } = client({ data: null, error: { message: 'boom' } });
    expect(await loadClientConsoleBrand(supabase, 't-1')).toEqual({
      businessName: null,
      businessLogoUrl: null,
      provider: null,
      panelBorder: null,
    });
  });
});

describe('providerBorderFromRow', () => {
  it('reads branding_colors.border, then branding.border', () => {
    expect(
      providerBorderFromRow({ name: 'A', logo_url: null, branding_colors: { border: '#D4AF37' }, branding: null }),
    ).toBe('#d4af37');
    expect(
      providerBorderFromRow({ name: 'A', logo_url: null, branding_colors: {}, branding: { border: '#112233' } }),
    ).toBe('#112233');
  });

  it('is null when the row has no valid border colour or cannot be read', () => {
    expect(providerBorderFromRow({ name: 'A', logo_url: null, branding_colors: { border: 'gold' }, branding: null })).toBeNull();
    expect(providerBorderFromRow({ name: 'A', logo_url: null, branding_colors: null, branding: null })).toBeNull();
    expect(providerBorderFromRow(null)).toBeNull();
  });
});
