import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { PLATFORM_BRAND } from '@/config/platform-brand';
import SelfServeShell from '@/components/selfserve/SelfServeShell';
import { loadCheckoutCountries } from '@/lib/billing/checkout-countries';
import { countryOptions, defaultSignupCountry } from '@/lib/selfserve/countries';
import { platformIcons } from '@/lib/branding/platform-metadata';
import { loadSelfServeBrand } from '@/lib/selfserve/direct-brand';
import { getOnboardingState } from '@/lib/selfserve/onboarding-state';
import { parsePlanParam, withPlan } from '@/lib/selfserve/plan-param';
import { SELF_SERVE_ROUTES } from '@/lib/selfserve/routes';
import { createClient } from '@/lib/supabase/server';
import OnboardingForm from './OnboardingForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Set up your assistant',
  icons: platformIcons(),
};

const LIST_LOCALE = 'en';

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const plan = parsePlanParam((await searchParams).plan);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(withPlan(PLATFORM_BRAND.routes.signUp, plan));
  }

  const state = await getOnboardingState(supabase, user.id);
  if (state.kind === 'has_tenant') {
    redirect(SELF_SERVE_ROUTES.clientHome);
  }
  if (state.kind === 'staff') {
    redirect(
      state.resellerSlug ? `/reseller/${encodeURIComponent(state.resellerSlug)}` : PLATFORM_BRAND.routes.resellerLogin,
    );
  }

  const [brand, checkoutCountries, requestHeaders] = await Promise.all([
    loadSelfServeBrand(),
    loadCheckoutCountries().catch((error: unknown) => {
      // The form still works: the visitor chooses, and checkout is checked
      // again by the server when they pay.
      console.error('[onboarding] checkout countries could not be read', error instanceof Error ? error.message : error);
      return [] as string[];
    }),
    headers(),
  ]);
  const countries = countryOptions(LIST_LOCALE);
  const countryName = (code: string) => countries.find((c) => c.code === code)?.name ?? code;

  return (
    <SelfServeShell
      brand={brand}
      title="Set up your assistant"
      intro="Tell us about your business. We'll create your assistant so you can try it in your console."
    >
      <OnboardingForm
        countries={countries}
        defaultCountry={defaultSignupCountry({
          // Set by Vercel from the visitor's connection; absent elsewhere.
          ipCountry: requestHeaders.get('x-vercel-ip-country'),
          checkoutCountries,
        })}
        checkoutCountryNames={checkoutCountries.map(countryName)}
      />
    </SelfServeShell>
  );
}
