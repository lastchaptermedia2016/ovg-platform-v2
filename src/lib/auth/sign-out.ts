import { safeNextPath } from '@/lib/auth/safe-next-path';

/**
 * Signing out of a console. One path for every console (client, reseller,
 * master admin) so each ends the session the same way.
 *
 * - The Supabase session is ended for this browser only (scope "local"), so
 *   signing out on a laptop does not sign the same person out on their phone.
 * - The page is then replaced, not pushed, so Back does not reopen a console
 *   page from the browser's memory, and no client state survives.
 * - The destination must be a path on this site.
 */

export interface SignOutAuth {
  signOut(options: { scope: 'local' }): Promise<{ error: { message: string } | null }>;
}

export const SIGN_OUT_FAILED = 'We could not sign you out. Please try again.';

/** Signs out, then leaves for the sign-in page. Returns an error message, or null when it left. */
export async function signOutAndLeave(
  auth: SignOutAuth,
  destination: string,
  leave: (path: string) => void,
): Promise<string | null> {
  const path = safeNextPath(destination, '/');
  try {
    const { error } = await auth.signOut({ scope: 'local' });
    if (error) return SIGN_OUT_FAILED;
  } catch {
    return SIGN_OUT_FAILED;
  }
  leave(path);
  return null;
}
