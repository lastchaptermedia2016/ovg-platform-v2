'use client';

import TurnstileWidget from './TurnstileWidget';
import type { CaptchaState } from './useCaptcha';

/** The Turnstile check for a form, or nothing when no site key is configured. */
export default function CaptchaField({
  captcha,
  action,
  theme = 'dark',
}: {
  captcha: CaptchaState;
  action: string;
  theme?: 'light' | 'dark' | 'auto';
}) {
  if (!captcha.siteKey) return null;
  return (
    <TurnstileWidget
      key={captcha.widgetKey}
      siteKey={captcha.siteKey}
      onToken={captcha.setToken}
      action={action}
      theme={theme}
    />
  );
}
