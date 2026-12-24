import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendQueuedBillingEmails } from './billing-emails';
import { retryUnprocessedEvents } from './events';
import { chargeSavedCard, requestRefund, settlePayment, type SettleOutcome } from './payments';

/**
 * The daily billing run, in order:
 *   1. lifecycle: past due beyond grace -> suspended; suspended 30 days or
 *      cancelled at period end -> ended (no charges);
 *   2. renewals and retries due today: charge the saved card;
 *   3. payments left unfinished (lost connection, a checkout the customer
 *      left): check each with Paystack;
 *   4. webhook events whose handling failed: handle again;
 *   5. refunds not yet requested: request them;
 *   6. queued billing emails: send;
 *   7. ended accounts past the retention period: delete their data, or only
 *      report what would be deleted while billing_purge_enabled is false.
 * Each step is independent: one failing does not stop the others.
 */

export interface DailyBillingReport {
  lifecycle: unknown;
  renewals: Record<string, number>;
  reconciled: number;
  events: number;
  refunds: number;
  emails: { sent: number; waiting: number } | null;
  purge: { dryRun: boolean; accounts: unknown[] } | null;
  errors: string[];
}

const BATCH = 200;

async function step<T>(name: string, errors: string[], run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const message = `${name}: ${err instanceof Error ? err.message : String(err)}`;
    console.error('[billing/daily]', message);
    errors.push(message);
    return fallback;
  }
}

const IdRows = z.array(z.object({ account_id: z.string() }));
const RefRows = z.array(z.object({ reference: z.string() }));

export async function runDailyBilling(appOrigin: string): Promise<DailyBillingReport> {
  const errors: string[] = [];

  const lifecycle = await step('lifecycle', errors, async () => {
    const { data, error } = await supabaseAdmin.rpc('billing_lifecycle_tick');
    if (error) throw new Error(error.message);
    const counts: unknown = data;
    return counts;
  }, null);

  const renewals = await step('renewals', errors, async () => {
    const { data, error } = await supabaseAdmin.rpc('billing_due_renewals').limit(BATCH);
    if (error) throw new Error(error.message);
    const counts: Record<string, number> = {};
    for (const row of IdRows.parse(data ?? [])) {
      let outcome: SettleOutcome | 'error';
      try {
        outcome = await chargeSavedCard({ accountId: row.account_id, kind: 'renewal' });
      } catch (err) {
        console.error('[billing/daily] renewal not charged:', row.account_id, err instanceof Error ? err.message : err);
        outcome = 'error';
      }
      counts[outcome] = (counts[outcome] ?? 0) + 1;
    }
    return counts;
  }, {});

  const reconciled = await step('reconcile', errors, async () => {
    const before = new Date(Date.now() - 15 * 60_000).toISOString();
    const { data, error } = await supabaseAdmin
      .from('billing_payments')
      .select('reference')
      .eq('status', 'pending')
      .lt('created_at', before)
      .order('created_at', { ascending: true })
      .limit(BATCH);
    if (error) throw new Error(error.message);
    const rows = RefRows.parse(data ?? []);
    for (const row of rows) {
      try {
        await settlePayment(row.reference);
      } catch (err) {
        console.error('[billing/daily] payment not checked:', row.reference, err instanceof Error ? err.message : err);
      }
    }
    return rows.length;
  }, 0);

  const events = await step('events', errors, () => retryUnprocessedEvents(), 0);

  const refunds = await step('refunds', errors, async () => {
    const { data, error } = await supabaseAdmin
      .from('billing_payments')
      .select('reference')
      .in('refund_status', ['needed', 'failed'])
      .limit(BATCH);
    if (error) throw new Error(error.message);
    let requested = 0;
    for (const row of RefRows.parse(data ?? [])) {
      if (await requestRefund(row.reference)) requested += 1;
    }
    return requested;
  }, 0);

  const emails = await step('emails', errors, () => sendQueuedBillingEmails(appOrigin), null);

  const purge = await step('purge', errors, async () => {
    const { data: setting, error: settingError } = await supabaseAdmin
      .from('platform_settings')
      .select('value')
      .eq('key', 'billing_purge_enabled')
      .maybeSingle();
    if (settingError) throw new Error(settingError.message);
    // Anything but an explicit true keeps the deletion to a report.
    const dryRun = z.object({ value: z.literal(true) }).safeParse(setting).success === false;
    const { data, error } = await supabaseAdmin.rpc('billing_purge_ended', { p_dry_run: dryRun });
    if (error) throw new Error(error.message);
    return { dryRun, accounts: z.array(z.unknown()).parse(data ?? []) };
  }, null);

  return { lifecycle, renewals, reconciled, events, refunds, emails, purge, errors };
}
