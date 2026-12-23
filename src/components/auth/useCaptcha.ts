'use client';

import { useCallback, useState } from 'react';
import { turnstileSiteKey } from '@/lib/auth/turnstile';

export interface CaptchaState {
  /** The public site key, or null when this build runs without a bot check. */
  siteKey: string | null;
  /** The current single-use token, or null. */
  token: string | null;
  /** Pass to TurnstileWidget's onToken. */
  setToken: (token: string | null) => void;
  /** Pass as the TurnstileWidget key, so reset() renders a fresh check. */
  widgetKey: number;
  /** True when the form may submit: a token is held, or no check is configured. */
  ready: boolean;
  /** Clear the token and render a new check. Call after every submit, since tokens are single-use. */
  reset: () => void;
  /** Value for options.captchaToken (undefined when no check is configured). */
  captchaToken: string | undefined;
}

/** Holds the Turnstile token for one form. */
export function useCaptcha(): CaptchaState {
  const [siteKey] = useState(turnstileSiteKey);
  const [token, setToken] = useState<string | null>(null);
  const [widgetKey, setWidgetKey] = useState(0);

  const reset = useCallback(() => {
    setToken(null);
    setWidgetKey((key) => key + 1);
  }, []);

  return {
    siteKey,
    token,
    setToken,
    widgetKey,
    ready: siteKey === null || token !== null,
    reset,
    captchaToken: siteKey ? token ?? undefined : undefined,
  };
}
