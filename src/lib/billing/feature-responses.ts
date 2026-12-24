import { NextResponse } from 'next/server';

/** The answer when the account's plan does not include the live inbox takeover. */
export function liveInboxNotIncludedResponse(): NextResponse {
  return NextResponse.json(
    { error: 'Replying to visitors yourself is not included in your plan.', feature: 'live_inbox' },
    { status: 403 },
  );
}
