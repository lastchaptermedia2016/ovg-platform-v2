import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase';
import { safeNextPath } from '@/lib/auth/safe-next-path';
import { PLATFORM_BRAND } from '@/config/platform-brand';
import { SELF_SERVE_ROUTES } from '@/lib/selfserve/routes';
import {
  isCurrentTermsParam,
  needsTermsAgreement,
  TERMS_PARAM,
  termsAgreementData,
} from '@/lib/selfserve/terms-agreement';

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const error = requestUrl.searchParams.get('error');
  // Only a path on this site: an absolute or protocol-relative URL here would
  // turn the sign-in link into an open redirect.
  const next = safeNextPath(requestUrl.searchParams.get('next'), '/reseller');

  // A self-serve sign-up (heading for onboarding) shows its error on the
  // sign-up page, where the sign-up hook's reason (a throwaway email domain,
  // too many sign-ups) makes sense; everything else keeps the reseller login.
  const isSelfServe = next === SELF_SERVE_ROUTES.onboarding || next.startsWith(`${SELF_SERVE_ROUTES.onboarding}?`);

  if (error) {
    if (isSelfServe) {
      const description = requestUrl.searchParams.get('error_description') ?? error;
      const target = new URL(PLATFORM_BRAND.routes.signUp, request.url);
      target.searchParams.set('error', description.slice(0, 200));
      return NextResponse.redirect(target);
    }
    return NextResponse.redirect(new URL(`/auth?error=${encodeURIComponent(error)}`, request.url));
  }

  if (code) {
    const supabase = await createClient();
    const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);

    if (!exchangeError) {
      // A Google sign-up ticked the terms box before leaving for Google; save
      // that now, once. If it fails, onboarding asks for the box again.
      const user = data.user;
      if (user && isCurrentTermsParam(requestUrl.searchParams.get(TERMS_PARAM)) && needsTermsAgreement(user.user_metadata)) {
        const { error: termsError } = await supabase.auth.updateUser({ data: termsAgreementData() });
        if (termsError) {
          console.error('[auth/callback] terms agreement not saved', termsError.message);
        }
      }
      return NextResponse.redirect(new URL(next, request.url));
    }
  }

  return NextResponse.redirect(new URL('/auth?error=auth-callback-failed', request.url));
}
