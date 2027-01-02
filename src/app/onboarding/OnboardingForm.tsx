'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import TermsAgreementField, { termsNotAgreedMessage } from '@/components/selfserve/TermsAgreementField';
import { countryHint, type CountryOption } from '@/lib/selfserve/countries';
import { onboardingErrorMessage } from '@/lib/selfserve/onboarding-errors';
import { SELF_SERVE_ROUTES } from '@/lib/selfserve/routes';
import { termsAgreementData } from '@/lib/selfserve/terms-agreement';
import { createClient } from '@/lib/supabase/client';

const inputClass =
  'lc-field w-full rounded-lg px-4 py-2.5 transition';

export default function OnboardingForm({
  countries,
  defaultCountry,
  checkoutCountryNames,
  needsAgreement,
  brandName,
  termsHref,
  privacyHref,
}: {
  countries: CountryOption[];
  defaultCountry: string;
  /** Where card payments are open now, by name, to explain why the country matters. */
  checkoutCountryNames: string[];
  /** True when this account has no recorded agreement to the terms yet. */
  needsAgreement: boolean;
  brandName: string;
  termsHref: string | null;
  privacyHref: string | null;
}) {
  const router = useRouter();
  const [businessName, setBusinessName] = useState('');
  const [website, setWebsite] = useState('');
  const [country, setCountry] = useState(defaultCountry);
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!country) {
      setError('Choose your country');
      return;
    }
    if (needsAgreement && !agreed) {
      setError(termsNotAgreedMessage(brandName));
      return;
    }

    setSubmitting(true);
    const supabase = createClient();
    // Saved before the account exists, so no account is created without it.
    if (needsAgreement) {
      const { error: termsError } = await supabase.auth.updateUser({ data: termsAgreementData() });
      if (termsError) {
        setError('We could not save your agreement to the terms. Please try again.');
        setSubmitting(false);
        return;
      }
    }
    // The database checks every field, creates the account, membership and
    // widget in one step, and returns the existing ones on a repeat call.
    const { error: rpcError } = await supabase.rpc('create_account_with_widget', {
      p_name: businessName,
      p_domain: website,
      p_country: country,
    });

    if (rpcError) {
      setError(onboardingErrorMessage(rpcError));
      setSubmitting(false);
      return;
    }

    router.replace(SELF_SERVE_ROUTES.clientHome);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div>
        <label htmlFor="onboarding-name" className="mb-1 block text-sm font-medium text-lc-text">
          Business name
        </label>
        <input
          id="onboarding-name"
          type="text"
          autoComplete="organization"
          required
          minLength={2}
          maxLength={100}
          value={businessName}
          onChange={(e) => setBusinessName(e.target.value)}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor="onboarding-website" className="mb-1 block text-sm font-medium text-lc-text">
          Website address
        </label>
        <input
          id="onboarding-website"
          type="text"
          inputMode="url"
          autoComplete="url"
          placeholder="example.com"
          required
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          className={inputClass}
        />
        <p className="mt-1 text-xs text-lc-muted">The website where you will put your assistant.</p>
      </div>
      <div>
        <label htmlFor="onboarding-country" className="mb-1 block text-sm font-medium text-lc-text">
          Country
        </label>
        <select
          id="onboarding-country"
          required
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          className={inputClass}
        >
          <option value="" disabled>
            Choose your country
          </option>
          {countries.map((option) => (
            <option key={option.code} value={option.code}>
              {option.name}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-lc-muted">
          {countryHint(checkoutCountryNames)}
        </p>
      </div>

      {needsAgreement && (
        <TermsAgreementField
          id="onboarding-terms"
          checked={agreed}
          onChange={setAgreed}
          brandName={brandName}
          termsHref={termsHref}
          privacyHref={privacyHref}
        />
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-red-400/30 bg-red-500/15 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-lc-accent px-4 py-2.5 text-sm font-semibold text-lc-on-accent transition hover:opacity-90 disabled:opacity-60"
      >
        {submitting ? 'Setting up…' : 'Create my assistant'}
      </button>
    </form>
  );
}

