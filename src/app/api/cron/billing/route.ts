import { NextResponse, type NextRequest } from 'next/server';
import { runDailyBilling } from '@/lib/billing/jobs';

/** Daily billing run (renewals, retries, grace, suspend, end, emails, purge). */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const report = await runDailyBilling(request.nextUrl.origin);
  if (report.errors.length > 0) console.error('[cron/billing] finished with errors:', report.errors);
  return NextResponse.json(report, { status: report.errors.length > 0 ? 500 : 200 });
}
