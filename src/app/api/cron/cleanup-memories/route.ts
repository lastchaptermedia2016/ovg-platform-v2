import { NextResponse, type NextRequest } from 'next/server';
import { VISITOR_NOTE_RETENTION_DAYS } from '@/config/legal/owner';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Daily: deletes the notes the assistant keeps about visitors who have not
 * been back within the window the privacy policy promises
 * (VISITOR_NOTE_RETENTION_DAYS). Scheduled in vercel.json; Vercel sends
 * CRON_SECRET as a bearer token.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data, error } = await supabaseAdmin.rpc('cleanup_expired_visitor_memories', {
    p_retention_days: VISITOR_NOTE_RETENTION_DAYS,
  });

  if (error) {
    console.error('[cron/cleanup-memories] cleanup failed:', error.message);
    return NextResponse.json({ error: 'Cleanup failed' }, { status: 500 });
  }

  // The function returns the number of rows it deleted.
  const deleted = typeof data === 'number' ? data : 0;
  return NextResponse.json({ deleted, retentionDays: VISITOR_NOTE_RETENTION_DAYS });
}
