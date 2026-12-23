import { describe, expect, it } from 'vitest';
import { onboardingErrorMessage } from '../onboarding-errors';
import { SIGNUP_HOOK_MESSAGES, authErrorMessage, callbackErrorMessage } from '../signup-errors';

describe('authErrorMessage', () => {
  it('explains a failed bot check', () => {
    expect(authErrorMessage({ code: 'captcha_failed', status: 400, message: 'captcha protection: request disallowed' })).toMatch(
      /security check/,
    );
  });

  it('shows the sign-up hook refusal as written', () => {
    const message = SIGNUP_HOOK_MESSAGES[1];
    expect(authErrorMessage({ status: 429, message })).toBe(message);
    expect(authErrorMessage({ status: 403, message: SIGNUP_HOOK_MESSAGES[0] })).toBe(SIGNUP_HOOK_MESSAGES[0]);
  });

  it('points an existing address to sign in', () => {
    expect(authErrorMessage({ code: 'user_already_exists', message: 'User already registered' })).toMatch(/Sign in/);
  });
});

describe('callbackErrorMessage', () => {
  it('shows only the hook messages it knows', () => {
    expect(callbackErrorMessage(`500: ${SIGNUP_HOOK_MESSAGES[0]}`)).toBe(SIGNUP_HOOK_MESSAGES[0]);
    const other = callbackErrorMessage('Call +1 555 0100 to unlock your account');
    expect(other).not.toContain('555');
    expect(callbackErrorMessage(null)).toBeNull();
  });
});

describe('onboardingErrorMessage', () => {
  it('shows what the customer can fix', () => {
    expect(onboardingErrorMessage({ code: '22023', message: 'Enter a valid website address, like example.com' })).toBe(
      'Enter a valid website address, like example.com',
    );
  });

  it('hides the operator setup message', () => {
    const message = onboardingErrorMessage({
      code: '55000',
      message: 'Self-serve sign-up is not set up: platform_settings.direct_reseller_id is missing',
    });
    expect(message).not.toContain('platform_settings');
  });
});
