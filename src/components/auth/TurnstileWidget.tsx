'use client';

import { useEffect, useRef, useState } from 'react';
import { TURNSTILE_SCRIPT_SRC } from '@/lib/auth/turnstile';

let turnstileLoader: Promise<TurnstileApi> | null = null;

/** Loads the Turnstile script once per page and resolves with its API. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileLoader) return turnstileLoader;

  turnstileLoader = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        turnstileLoader = null;
        reject(new Error('The security check did not start.'));
      }
    };
    script.onerror = () => {
      turnstileLoader = null;
      script.remove();
      reject(new Error('The security check could not load.'));
    };
    document.head.appendChild(script);
  });

  return turnstileLoader;
}

interface TurnstileWidgetProps {
  siteKey: string;
  /** Called with a fresh token, or null when it expires or the check fails. */
  onToken: (token: string | null) => void;
  /** Shown in Cloudflare analytics, e.g. "sign-up". Letters, digits, - and _ only. */
  action?: string;
  theme?: 'light' | 'dark' | 'auto';
}

/**
 * Renders a Cloudflare Turnstile check. Tokens are single-use: after a failed
 * submit the parent remounts this component (see useCaptcha) to get a new one.
 */
export default function TurnstileWidget({ siteKey, onToken, action, theme = 'auto' }: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onTokenRef = useRef(onToken);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    let widgetId: string | null = null;
    let cancelled = false;

    loadTurnstile()
      .then((api) => {
        const container = containerRef.current;
        if (cancelled || !container) return;
        widgetId = api.render(container, {
          sitekey: siteKey,
          action,
          theme,
          size: 'flexible',
          callback: (token) => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => onTokenRef.current(null),
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : 'The security check could not load.');
        onTokenRef.current(null);
      });

    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) {
        window.turnstile.remove(widgetId);
      }
    };
  }, [siteKey, action, theme]);

  return (
    <div>
      <div ref={containerRef} className="min-h-[65px]" />
      {loadError && (
        <p className="mt-2 text-xs text-red-400" role="alert">
          {loadError} Check your connection or turn off content blockers, then reload the page.
        </p>
      )}
    </div>
  );
}
