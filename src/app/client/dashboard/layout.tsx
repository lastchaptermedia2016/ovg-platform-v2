import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getOnboardingState, type OnboardingState } from '@/lib/selfserve/onboarding-state';
import { SELF_SERVE_ROUTES } from '@/lib/selfserve/routes';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  let tenantId: string | null = null;
  if (user?.id) {
    let state: OnboardingState | null = null;
    try {
      state = await getOnboardingState(supabase, user.id);
    } catch (error) {
      // A failed read leaves the console to its own client-side checks; it
      // must never send an existing client to onboarding.
      console.error('[client dashboard] could not resolve the tenant', error);
    }
    // A new self-serve customer has no account yet: set it up first.
    if (state?.kind === 'needs_onboarding') {
      redirect(SELF_SERVE_ROUTES.onboarding);
    }
    if (state?.kind === 'has_tenant') {
      tenantId = state.tenantId;
    }
  }

  const payload = user
    ? {
        tenantId,
        user: {
          id: user.id,
          email: user.email || undefined,
        },
      }
    : null;

  if (!payload) {
    return <>{children}</>;
  }

  return (
    <>
      {children}
      <script
        id="__INITIAL_SESSION__"
        type="application/json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(payload) }}
      />
    </>
  );
}
