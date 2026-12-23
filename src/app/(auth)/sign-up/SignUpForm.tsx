'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import CaptchaField from '@/components/auth/CaptchaField';
import { useCaptcha } from '@/components/auth/useCaptcha';
import type { WidgetPlanId } from '@/config/widget-plans';
import { authErrorMessage } from '@/lib/selfserve/signup-errors';
import { authCallbackUrl, onboardingPath } from '@/lib/selfserve/routes';
import { createClient } from '@/lib/supabase/client';

const MIN_PASSWORD_LENGTH = 8;

const inputClass =
  'w-full rounded-lg border border-gray-300 px-4 py-2.5 text-gray-900 outline-none transition focus:border-transparent focus:ring-2 focus:ring-[var(--ss-accent)]';

interface SignUpFormProps {
  plan: WidgetPlanId | null;
  /** An error to show on arrival, e.g. a refused Google sign-up. */
  initialError: string | null;
  brandName: string;
  termsHref: string | null;
  privacyHref: string | null;
  signInHref: string;
}

export default function SignUpForm({ plan, initialError, brandName, termsHref, privacyHref, signInHref }: SignUpFormProps) {
  const router = useRouter();
  const captcha = useCaptcha();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (!agreed) {
      setError(`Tick the box to agree to the ${brandName} terms before you continue.`);
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (!captcha.ready) {
      setError('Please complete the security check.');
      return;
    }

    setSubmitting(true);
    const supabase = createClient();
    const { data, error: signUpError } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        captchaToken: captcha.captchaToken,
        emailRedirectTo: authCallbackUrl(window.location.origin, plan),
        data: {
          full_name: name.trim(),
          terms_accepted_at: new Date().toISOString(),
          signup_plan: plan,
        },
      },
    });
    // Tokens are single-use, so every attempt needs a fresh check.
    captcha.reset();

    if (signUpError) {
      setError(authErrorMessage(signUpError));
      setSubmitting(false);
      return;
    }

    if (data.session) {
      // Email confirmation is off: the visitor is signed in already.
      router.replace(onboardingPath(plan));
      return;
    }

    // Email confirmation is on (or the address already has an account, which
    // Supabase does not reveal): the link in the email finishes sign-up.
    setSentTo(email.trim());
    setSubmitting(false);
  };

  const handleGoogle = async () => {
    setError(null);
    if (!agreed) {
      setError(`Tick the box to agree to the ${brandName} terms before you continue.`);
      return;
    }
    setSubmitting(true);
    const supabase = createClient();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: authCallbackUrl(window.location.origin, plan) },
    });
    if (oauthError) {
      setError(authErrorMessage(oauthError));
      setSubmitting(false);
    }
  };

  if (sentTo) {
    return (
      <div role="status" className="space-y-3 text-sm text-gray-700">
        <p className="text-base font-semibold text-gray-900">Check your email</p>
        <p>
          We sent a link to <span className="font-medium text-gray-900">{sentTo}</span>. Open it to confirm your
          address and finish setting up your assistant.
        </p>
        <p className="text-gray-500">Nothing there after a few minutes? Check your spam folder.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={handleGoogle}
        disabled={submitting}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-800 transition hover:bg-gray-50 disabled:opacity-60"
      >
        Continue with Google
      </button>

      <div className="flex items-center gap-3 text-xs uppercase tracking-wide text-gray-400">
        <span className="h-px flex-1 bg-gray-200" />
        or with email
        <span className="h-px flex-1 bg-gray-200" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="signup-name" className="mb-1 block text-sm font-medium text-gray-700">
            Your name
          </label>
          <input
            id="signup-name"
            type="text"
            autoComplete="name"
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="signup-email" className="mb-1 block text-sm font-medium text-gray-700">
            Email
          </label>
          <input
            id="signup-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="signup-password" className="mb-1 block text-sm font-medium text-gray-700">
            Password
          </label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
          <p className="mt-1 text-xs text-gray-500">At least {MIN_PASSWORD_LENGTH} characters.</p>
        </div>

        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-[var(--ss-accent)]"
          />
          <span>
            I agree to the {brandName} <LegalLink href={termsHref}>terms of service</LegalLink> and{' '}
            <LegalLink href={privacyHref}>privacy policy</LegalLink>.
          </span>
        </label>

        <CaptchaField captcha={captcha} action="sign-up" theme="light" />

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || !captcha.ready}
          className="w-full rounded-lg bg-[var(--ss-accent)] px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
        >
          {submitting ? 'Creating your account…' : 'Create account'}
        </button>
      </form>

      <p className="text-center text-sm text-gray-600">
        Already have an account?{' '}
        <Link href={signInHref} className="font-semibold text-[var(--ss-accent)] hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

function LegalLink({ href, children }: { href: string | null; children: string }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-[var(--ss-accent)] underline">
      {children}
    </a>
  );
}
