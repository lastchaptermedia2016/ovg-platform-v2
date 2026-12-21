import { describe, expect, it } from 'vitest';
import {
  brandFromReseller,
  formatMoney,
  paymentFailedEmail,
  paymentSucceededEmail,
  subscriptionEndedEmail,
  subscriptionEndingEmail,
  usage100Email,
  usage80Email,
  welcomeEmail,
  type EmailContext,
  type RenderedEmail,
} from '..';

const CONTEXT: EmailContext = {
  brand: { name: 'Acme Voice', primaryColor: '#1d4ed8', logoUrl: 'https://cdn.acme.test/logo.png' },
  locale: 'en-ZA',
  timeZone: 'Africa/Johannesburg',
  recipientName: 'Thandi',
};

const URL_BILLING = 'https://app.acme.test/client/billing';

function expectWellFormed(email: RenderedEmail): void {
  expect(email.subject.length).toBeGreaterThan(0);
  expect(email.html.startsWith('<!DOCTYPE html>')).toBe(true);
  expect(email.html).toContain('Acme Voice');
  expect(email.html).toContain('#1d4ed8');
  expect(email.html).toContain('https://cdn.acme.test/logo.png');
  expect(email.text).toContain('Hi Thandi,');
  expect(email.text).toContain("You're receiving this email about your Acme Voice account.");
  expect(email.text).not.toMatch(/<[a-z]/i);
}

describe('email templates', () => {
  it('renders the welcome email', () => {
    const email = welcomeEmail({ ...CONTEXT, consoleUrl: 'https://app.acme.test/client/dashboard' });
    expectWellFormed(email);
    expect(email.subject).toBe('Welcome to Acme Voice');
    expect(email.text).toContain('preview');
    expect(email.text).toContain('Open your console: https://app.acme.test/client/dashboard');
  });

  it('renders the 80% usage email for conversations', () => {
    const email = usage80Email({
      ...CONTEXT,
      planName: 'Growth',
      metric: 'conversation',
      used: 1600,
      included: 2000,
      periodEnd: '2027-01-20T22:00:00Z',
      billingUrl: URL_BILLING,
    });
    expectWellFormed(email);
    expect(email.subject).toBe("Acme Voice: you've used 80% of your conversations");
    expect(email.text).toMatch(/includes 2\s000 conversations/);
    expect(email.text).toMatch(/used 1\s600 so far/);
    expect(email.text).toContain('21 January 2027');
  });

  it('renders the 100% usage email for voice in whole minutes', () => {
    const email = usage100Email({
      ...CONTEXT,
      planName: 'Starter',
      metric: 'voice_second',
      used: 6030,
      included: 6000,
      periodEnd: '2027-01-20T22:00:00Z',
      billingUrl: URL_BILLING,
    });
    expectWellFormed(email);
    expect(email.subject).toBe("Acme Voice: you've used all your voice minutes for this period");
    expect(email.text).toContain('all 100 voice minutes');
    expect(email.text).toContain('microphone');
  });

  it('describes the lead form when conversations run out', () => {
    const email = usage100Email({
      ...CONTEXT,
      planName: 'Starter',
      metric: 'conversation',
      used: 500,
      included: 500,
      periodEnd: '2027-01-20T22:00:00Z',
      billingUrl: URL_BILLING,
    });
    expect(email.text).toContain('contact form');
  });

  it('renders the payment succeeded email with the amount in rand', () => {
    const email = paymentSucceededEmail({
      ...CONTEXT,
      planName: 'Growth',
      amountMinor: 129900,
      currency: 'ZAR',
      paidUntil: '2027-01-21T10:00:00Z',
      billingUrl: URL_BILLING,
    });
    expectWellFormed(email);
    expect(email.text).toContain(formatMoney(129900, 'ZAR', CONTEXT));
    expect(formatMoney(129900, 'ZAR', CONTEXT)).toMatch(/^R\s?1\s?299,00$/);
    expect(email.text).toContain('21 January 2027');
  });

  it('renders the payment failed email with retry and live-until dates', () => {
    const email = paymentFailedEmail({
      ...CONTEXT,
      planName: 'Pro',
      amountMinor: 15900,
      currency: 'USD',
      updatePaymentUrl: 'https://paystack.test/update/abc',
      nextRetryAt: '2027-01-24T08:00:00Z',
      liveUntil: '2027-01-28T08:00:00Z',
    });
    expectWellFormed(email);
    expect(email.text).toContain(formatMoney(15900, 'USD', CONTEXT));
    expect(email.text).toContain("We'll try again on 24 January 2027");
    expect(email.text).toContain('stays live until 28 January 2027');
    expect(email.text).toContain('Update your card: https://paystack.test/update/abc');
  });

  it('leaves out retry and live-until sentences when there are none', () => {
    const email = paymentFailedEmail({
      ...CONTEXT,
      planName: 'Pro',
      amountMinor: 15900,
      currency: 'USD',
      updatePaymentUrl: 'https://paystack.test/update/abc',
      nextRetryAt: null,
      liveUntil: null,
    });
    expect(email.text).not.toContain('try again');
    expect(email.text).not.toContain('stays live');
  });

  it.each(['cancelled', 'payment_overdue'] as const)('renders the subscription ending email (%s)', (reason) => {
    const email = subscriptionEndingEmail({
      ...CONTEXT,
      planName: 'Growth',
      reason,
      endsAt: '2027-02-01T10:00:00Z',
      billingUrl: URL_BILLING,
    });
    expectWellFormed(email);
    expect(email.subject).toContain('1 February 2027');
    expect(email.text).toContain(reason === 'cancelled' ? 'Keep my plan' : 'Update your card');
  });

  it('renders the subscription ended email with and without a retention date', () => {
    const kept = subscriptionEndedEmail({
      ...CONTEXT,
      planName: 'Growth',
      dataRetainedUntil: '2027-05-01T10:00:00Z',
      billingUrl: URL_BILLING,
    });
    expectWellFormed(kept);
    expect(kept.text).toMatch(/until 0?1 May 2027/);

    const noDate = subscriptionEndedEmail({ ...CONTEXT, planName: 'Growth', dataRetainedUntil: null, billingUrl: URL_BILLING });
    expect(noDate.text).not.toContain('We keep your settings');
  });
});

describe('email rendering safety', () => {
  it('escapes brand and recipient names in the HTML', () => {
    const email = welcomeEmail({
      ...CONTEXT,
      brand: { name: 'Bob & <script>alert(1)</script>', primaryColor: null, logoUrl: null },
      recipientName: '"><img src=x>',
      consoleUrl: 'https://app.acme.test/',
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<img src=x>');
    expect(email.html).toContain('Bob &amp; &lt;script&gt;');
  });

  it('refuses a javascript: link', () => {
    expect(() => welcomeEmail({ ...CONTEXT, consoleUrl: 'javascript:alert(1)' })).toThrow('http or https');
  });

  it('uses neutral styling and the name as text when the brand has no colour or logo', () => {
    const email = welcomeEmail({
      ...CONTEXT,
      brand: { name: 'Plain Co', primaryColor: null, logoUrl: null },
      consoleUrl: 'https://app.acme.test/',
    });
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('#27272a');
  });

  it('picks readable button text for light and dark accents', () => {
    const light = welcomeEmail({ ...CONTEXT, brand: { ...CONTEXT.brand, primaryColor: '#facc15' }, consoleUrl: 'https://a.test/' });
    const dark = welcomeEmail({ ...CONTEXT, brand: { ...CONTEXT.brand, primaryColor: '#1e3a8a' }, consoleUrl: 'https://a.test/' });
    expect(light.html).toContain('color:#000000;text-decoration:none');
    expect(dark.html).toContain('color:#ffffff;text-decoration:none');
  });
});

describe('brandFromReseller', () => {
  it('reads branding_colors.primary and logo_url first', () => {
    expect(
      brandFromReseller({
        name: ' Acme Voice ',
        logo_url: 'https://cdn.acme.test/logo.png',
        branding_colors: { primary: '#ABC', secondary: '#000000' },
        branding: { primary: '#ff0000', logo_url: 'https://cdn.acme.test/other.png' },
      }),
    ).toEqual({ name: 'Acme Voice', primaryColor: '#aabbcc', logoUrl: 'https://cdn.acme.test/logo.png' });
  });

  it('falls back to the branding object and drops invalid values', () => {
    expect(
      brandFromReseller({
        name: 'Acme Voice',
        logo_url: 'http://insecure.test/logo.png',
        branding_colors: { primary: 'not-a-colour' },
        branding: { primary: '#00ff00', logo_url: 'https://cdn.acme.test/fallback.png' },
      }),
    ).toEqual({ name: 'Acme Voice', primaryColor: '#00ff00', logoUrl: 'https://cdn.acme.test/fallback.png' });

    expect(brandFromReseller({ name: 'Acme Voice', logo_url: null, branding_colors: null, branding: null })).toEqual({
      name: 'Acme Voice',
      primaryColor: null,
      logoUrl: null,
    });
  });

  it('refuses a reseller with no name', () => {
    expect(() => brandFromReseller({ name: '  ', logo_url: null, branding_colors: null, branding: null })).toThrow();
  });
});
