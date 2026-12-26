'use client';

import { useMemo, useSyncExternalStore } from 'react';

/**
 * The session snapshot that app/client/dashboard/layout.tsx embeds as
 * <script id="__INITIAL_SESSION__">.
 *
 * Reading the script during render gave the server (no document) and the
 * browser different first renders, so React threw a hydration error and
 * rebuilt the page. useSyncExternalStore renders the server snapshot (null)
 * during hydration and then the browser's, so both sides match.
 */
export interface InitialSession {
  tenantId: string | null;
  access_token?: string | null;
  user?: { id: string; email?: string };
}

export const INITIAL_SESSION_ELEMENT_ID = '__INITIAL_SESSION__';

// The script is written once by the server and never changes, so there is
// nothing to subscribe to.
const subscribe = () => () => {};

function readSnapshot(): string | null {
  return document.getElementById(INITIAL_SESSION_ELEMENT_ID)?.textContent ?? null;
}

function readServerSnapshot(): string | null {
  return null;
}

/** Parses the embedded JSON; null when it is missing or malformed. */
export function parseInitialSession(raw: string | null): InitialSession | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const row = value as Record<string, unknown>;
    return {
      tenantId: typeof row.tenantId === 'string' && row.tenantId ? row.tenantId : null,
      access_token: typeof row.access_token === 'string' ? row.access_token : null,
      user:
        typeof row.user === 'object' && row.user !== null && typeof (row.user as { id?: unknown }).id === 'string'
          ? (row.user as { id: string; email?: string })
          : undefined,
    };
  } catch {
    return null;
  }
}

/** The embedded session: null on the server and during hydration, then the browser's value. */
export function useInitialSession(): InitialSession | null {
  // The snapshot is the raw string, so React sees a stable value between renders.
  const raw = useSyncExternalStore(subscribe, readSnapshot, readServerSnapshot);
  return useMemo(() => parseInitialSession(raw), [raw]);
}
