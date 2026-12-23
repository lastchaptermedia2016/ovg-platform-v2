import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PLATFORM_BRAND } from '@/config/platform-brand';
import SelfServeShell from '@/components/selfserve/SelfServeShell';
import { loadSelfServeBrand } from '@/lib/selfserve/direct-brand';
import { parsePlanParam } from '@/lib/selfserve/plan-param';
import { callbackErrorMessage } from '@/lib/selfserve/signup-errors';
import { onboardingPath } from '@/lib/selfserve/routes';
import { createClient } from '@/lib/supabase/server';
import SignUpForm from './SignUpForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Start your free preview',
};

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const plan = parsePlanParam(params.plan);
  // Set by the auth callback when a Google sign-up was refused. Only the sign-up
  // hook's known reasons are shown; any other text gets a fixed line.
  const callbackError = callbackErrorMessage(typeof params.error === 'string' ? params.error : null);

  // Someone already signed in goes straight on; onboarding sends them to their
  // console when their account already exists.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    redirect(onboardingPath(plan));
  }

  const brand = await loadSelfServeBrand();

  return (
    <SelfServeShell
      brand={brand}
      title="Start your free preview"
      intro="Set up your assistant and try it in your console. You only pay when you put it on your website."
    >
      <SignUpForm
        plan={plan}
        initialError={callbackError}
        brandName={brand.name}
        termsHref={PLATFORM_BRAND.legal.terms}
        privacyHref={PLATFORM_BRAND.legal.privacy}
        signInHref={PLATFORM_BRAND.routes.clientLogin}
      />
    </SelfServeShell>
  );
}
