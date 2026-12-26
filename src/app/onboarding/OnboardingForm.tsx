'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { countryHint, type CountryOption } from '@/lib/selfserve/countries';
import { onboardingErrorMessage } from '@/lib/selfserve/onboarding-errors';
import { SELF_SERVE_ROUTES } from '@/lib/selfserve/routes';
import { createClient } from '@/lib/supabase/client';

const inputClass =
  'w-full rounded-lg border border-gray-300 px-4 py-2.5 text-gray-900 outline-none transition focus:border-transparent focus:ring-2 focus:ring-[var(--ss-accent)]';

export default function OnboardingForm({
  countries,
  defaultCountry,
  checkoutCountryNames,
}: {
  countries: CountryOption[];
  defaultCountry: string;
  /** Where card payments are open now, by name, to explain why the country matters. */
  checkoutCountryNames: string[];
}) {
  const router = useRouter();
  const [businessName, setBusinessName] = useState('');
  const [website, setWebsite] = useState('');
  const [country, setCountry] = useState(defaultCountry);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!country) {
      setError('Choose your country');
      return;
    }

    setSubmitting(true);
    const supabase = createClient();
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
        <label htmlFor="onboarding-name" className="mb-1 block text-sm font-medium text-gray-700">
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
        <label htmlFor="onboarding-website" className="mb-1 block text-sm font-medium text-gray-700">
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
        <p className="mt-1 text-xs text-gray-500">The website where you will put your assistant.</p>
      </div>
      <div>
        <label htmlFor="onboarding-country" className="mb-1 block text-sm font-medium text-gray-700">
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
        <p className="mt-1 text-xs text-gray-500">
          {countryHint(checkoutCountryNames)}
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-[var(--ss-accent)] px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
      >
        {submitting ? 'Setting up…' : 'Create my assistant'}
      </button>
    </form>
  );
}

