import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { PaystackWebhookEvent } from './paystack';
import { settlePayment } from './payments';

/**
 * Paystack webhook events. Each delivery is stored first (a redelivery of the
 * same body is recognised and skipped), then handled after the 200 is sent.
 * A handling that fails stays unprocessed and the daily job tries again.
 *
 * Only charge.success changes anything: it names a payment reference, which
 * is settled exactly as the return page and the daily job settle it (checked
 * with Paystack, applied once at its own amount). Other events are kept for
 * the record. The platform keeps its own billing cycle, so Paystack
 * subscription and invoice events do not apply.
 */

/** Stores the event; null when this exact delivery was stored before. */
export async function recordPaystackEvent(event: PaystackWebhookEvent): Promise<{ id: string } | null> {
  const { data, error } = await supabaseAdmin
    .from('billing_events')
    .upsert(
      { provider: 'paystack', event_key: event.key, event_type: event.type, payload: event.payload },
      { onConflict: 'provider,event_key', ignoreDuplicates: true },
    )
    .select('id')
    .maybeSingle();
  if (error) throw new Error(`billing event not stored: ${error.message}`);
  const row = z.object({ id: z.string() }).safeParse(data);
  return row.success ? row.data : null;
}

const StoredEventSchema = z.object({
  id: z.string(),
  event_type: z.string(),
  attempts: z.number().int(),
  payload: z.object({ data: z.object({ reference: z.string().nullish() }).passthrough() }).passthrough(),
});

async function handle(eventType: string, reference: string | null): Promise<string> {
  if (eventType !== 'charge.success') return 'ignored';
  if (!reference) return 'no reference';
  return settlePayment(reference);
}

/** Handles one stored event and records the outcome. Never throws. */
export async function processBillingEvent(eventId: string): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('billing_events')
    .select('id, event_type, attempts, payload')
    .eq('id', eventId)
    .is('processed_at', null)
    .maybeSingle();
  if (error) {
    console.error('[billing] event could not be read:', eventId, error.message);
    return;
  }
  const event = StoredEventSchema.safeParse(data);
  if (!event.success) return;

  try {
    const outcome = await handle(event.data.event_type, event.data.payload.data.reference ?? null);
    await supabaseAdmin
      .from('billing_events')
      .update({ processed_at: new Date().toISOString(), outcome, attempts: event.data.attempts + 1, last_error: null })
      .eq('id', event.data.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[billing] event not handled; the daily job retries it:', event.data.id, message);
    await supabaseAdmin
      .from('billing_events')
      .update({ attempts: event.data.attempts + 1, last_error: message.slice(0, 1000) })
      .eq('id', event.data.id);
  }
}

/** Events received more than a few minutes ago and still unprocessed. */
export async function retryUnprocessedEvents(limit = 100, maxAttempts = 20): Promise<number> {
  const before = new Date(Date.now() - 5 * 60_000).toISOString();
  const { data, error } = await supabaseAdmin
    .from('billing_events')
    .select('id')
    .is('processed_at', null)
    .lt('received_at', before)
    .lt('attempts', maxAttempts)
    .order('received_at', { ascending: true })
    .limit(limit);
  if (error) throw new Error(`unprocessed billing events could not be read: ${error.message}`);
  const rows = z.array(z.object({ id: z.string() })).parse(data ?? []);
  for (const row of rows) {
    await processBillingEvent(row.id);
  }
  return rows.length;
}
