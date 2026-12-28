import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLATFORM_BRAND } from '@/config/platform-brand';
import {
  LEGAL_BILLING_RULES,
  LEGAL_OWNER,
  LEGAL_ROUTES,
  LEGAL_VERSION,
  detail,
  isLegalDraft,
  missingOwnerDetails,
  privacyPolicy,
  termsOfService,
  type LegalDocument,
  type LegalOwner,
} from '..';

const ROOT = process.cwd();
const BILLING_MIGRATION = join(ROOT, 'supabase/migrations/20261224220000_paystack_billing.sql');

const FULL_OWNER: LegalOwner = {
  tradingName: 'Lastchapter AI',
  proprietorName: 'A Person',
  physicalAddress: '1 Example Street, Cape Town, 8001',
  email: 'hello@example.com',
  phone: '+27 21 000 0000',
  informationOfficer: 'A Person',
  vatNumber: null,
};

function allText(document: LegalDocument): string {
  return [
    document.title,
    document.summary,
    ...document.sections.flatMap((section) => [
      section.heading,
      ...section.blocks.flatMap((block) => (block.kind === 'paragraph' ? [block.text] : block.items)),
    ]),
  ].join('\n');
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === '__tests__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

describe.each([
  ['terms', termsOfService()],
  ['privacy', privacyPolicy()],
] as const)('%s document', (slug, document) => {
  it('has its slug, a title, a summary and sections', () => {
    expect(document.slug).toBe(slug);
    expect(document.title.trim()).not.toBe('');
    expect(document.summary.trim()).not.toBe('');
    expect(document.sections.length).toBeGreaterThan(5);
  });

  it('gives every section a unique anchor and numbers the headings in order', () => {
    const ids = document.sections.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
    document.sections.forEach((section, index) => {
      expect(section.heading.startsWith(`${index + 1}. `)).toBe(true);
    });
  });

  it('has no empty blocks', () => {
    for (const section of document.sections) {
      expect(section.blocks.length).toBeGreaterThan(0);
      for (const block of section.blocks) {
        if (block.kind === 'paragraph') expect(block.text.trim()).not.toBe('');
        else for (const item of block.items) expect(item.trim()).not.toBe('');
      }
    }
  });

  it('names the business and leaves visible gaps only for missing owner details', () => {
    expect(allText(document)).toContain(LEGAL_OWNER.tradingName);
    const complete = slug === 'terms' ? termsOfService(FULL_OWNER) : privacyPolicy(FULL_OWNER);
    expect(allText(complete)).not.toContain('[to be added]');
    expect(allText(complete)).toContain(FULL_OWNER.physicalAddress);
  });

  it('is routed to a page that exists', () => {
    const page = join(ROOT, 'src/app/(marketing)', slug, 'page.tsx');
    expect(LEGAL_ROUTES[slug]).toBe(`/${slug}`);
    expect(existsSync(page)).toBe(true);
  });
});

describe('legal owner details', () => {
  it('lists nothing as missing once every required detail is filled', () => {
    expect(missingOwnerDetails(FULL_OWNER)).toEqual([]);
    expect(isLegalDraft(FULL_OWNER, '2027-01-15')).toBe(false);
  });

  it('stays a draft while a detail or the effective date is missing', () => {
    expect(isLegalDraft(FULL_OWNER, null)).toBe(true);
    expect(isLegalDraft({ ...FULL_OWNER, physicalAddress: '  ' }, '2027-01-15')).toBe(true);
    expect(missingOwnerDetails({ ...FULL_OWNER, informationOfficer: null })).toEqual(['Information officer']);
  });

  it('shows a gap in place of a missing detail', () => {
    expect(detail(null)).toBe('[to be added]');
    expect(detail('  ')).toBe('[to be added]');
    expect(detail(' Cape Town ')).toBe('Cape Town');
  });

  it('takes the contact details from the platform brand', () => {
    expect(LEGAL_OWNER.email).toBe(PLATFORM_BRAND.contact.email);
    expect(LEGAL_OWNER.phone).toBe(PLATFORM_BRAND.contact.whatsapp?.display ?? null);
  });

  it('states VAT according to the VAT number', () => {
    expect(allText(termsOfService({ ...FULL_OWNER, vatNumber: null }))).toContain('not registered for VAT');
    expect(allText(termsOfService({ ...FULL_OWNER, vatNumber: '4000000000' }))).toContain('4000000000');
  });

  it('dates the version so a sign-up records which text was agreed to', () => {
    expect(LEGAL_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('billing rules in the terms', () => {
  const sql = readFileSync(BILLING_MIGRATION, 'utf8');
  const setting = (key: string) => {
    const match = sql.match(new RegExp(`\\('${key}',\\s*'([^']+)'::jsonb\\)`));
    if (!match) throw new Error(`${key} is not seeded in the billing migration`);
    return JSON.parse(match[1]) as unknown;
  };

  it('match the platform settings the billing run uses', () => {
    expect(setting('billing_grace_days')).toBe(LEGAL_BILLING_RULES.graceDays);
    expect(setting('billing_suspend_days')).toBe(LEGAL_BILLING_RULES.suspendDays);
    expect(setting('billing_retention_days')).toBe(LEGAL_BILLING_RULES.retentionDays);
    expect(setting('billing_checkout_countries')).toEqual(LEGAL_BILLING_RULES.checkoutCountries);
  });

  it('match the validity of every top-up pack', () => {
    const packs = [...sql.matchAll(/\('(\w+)',\s*'[^']+',\s*'\w+',\s*\d+,\s*(\d+),\s*\d+\)/g)];
    expect(packs.length).toBeGreaterThan(0);
    for (const [, , validity] of packs) expect(Number(validity)).toBe(LEGAL_BILLING_RULES.packValidityDays);
  });

  it('are the numbers the terms quote', () => {
    const text = allText(termsOfService());
    expect(text).toContain(`${LEGAL_BILLING_RULES.graceDays} days`);
    expect(text).toContain(`${LEGAL_BILLING_RULES.suspendDays} days`);
    expect(text).toContain(`${LEGAL_BILLING_RULES.retentionDays} days`);
    expect(text).toContain(`${LEGAL_BILLING_RULES.packValidityDays} days`);
    expect(allText(privacyPolicy())).toContain(`${LEGAL_BILLING_RULES.retentionDays} days`);
  });
});

describe('providers named in the privacy policy', () => {
  // Each pattern marks code that sends personal information to a provider.
  // If the code uses the provider, the policy must name it.
  const providers: Array<[string, RegExp]> = [
    ['Supabase', /@supabase\//],
    ['Groq', /groq-sdk|GROQ_API_KEY/],
    ['Paystack', /api\.paystack\.co|PAYSTACK_SECRET_KEY/],
    ['Resend', /api\.resend\.com/],
    ['Cloudflare', /challenges\.cloudflare\.com|TURNSTILE/],
    ['Google', /provider:\s*'google'/],
  ];
  const code = sourceFiles(join(ROOT, 'src')).map((path) => readFileSync(path, 'utf8')).join('\n');
  const policy = allText(privacyPolicy());

  it.each(providers)('names %s when the code uses it', (name, pattern) => {
    if (pattern.test(code)) expect(policy).toContain(name);
  });

  it('names the host', () => {
    expect(policy).toContain('Vercel');
  });
});

describe('sign-up', () => {
  it('links the agreement box to both documents', () => {
    expect(PLATFORM_BRAND.legal.terms).toBe(LEGAL_ROUTES.terms);
    expect(PLATFORM_BRAND.legal.privacy).toBe(LEGAL_ROUTES.privacy);
  });

  it('records the agreement on every way in', () => {
    const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
    const form = read('src/app/(auth)/sign-up/SignUpForm.tsx');
    // Email sign-up saves it with the account; Google carries it to the callback.
    expect(form).toMatch(/\.\.\.termsAgreementData\(\)/);
    expect(form).toMatch(/termsVersion:\s*LEGAL_VERSION/);
    expect(read('src/app/api/auth/callback/route.ts')).toMatch(/updateUser\(\{\s*data:\s*termsAgreementData\(\)/);
    // Anyone still without it is asked on onboarding.
    expect(read('src/app/onboarding/page.tsx')).toMatch(/needsAgreement=\{needsTermsAgreement\(user\.user_metadata\)\}/);
    expect(read('src/app/onboarding/OnboardingForm.tsx')).toMatch(/updateUser\(\{\s*data:\s*termsAgreementData\(\)/);
  });
});
