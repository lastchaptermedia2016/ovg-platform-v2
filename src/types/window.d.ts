export {};

declare global {
  /** Options for window.turnstile.render (Cloudflare Turnstile, explicit rendering). */
  interface TurnstileRenderOptions {
    sitekey: string;
    callback?: (token: string) => void;
    'expired-callback'?: () => void;
    'error-callback'?: () => void;
    theme?: 'light' | 'dark' | 'auto';
    action?: string;
    size?: 'normal' | 'flexible' | 'compact';
  }

  /** The part of the Turnstile browser API this app uses. */
  interface TurnstileApi {
    render(container: HTMLElement, options: TurnstileRenderOptions): string;
    reset(widgetId?: string): void;
    remove(widgetId: string): void;
  }

  interface Window {
    __ZEEDER_DEBUG_PROFILE__: ZeederClientProfile | null;
    /** Set by the Turnstile script once it has loaded. */
    turnstile?: TurnstileApi;
  }
}
