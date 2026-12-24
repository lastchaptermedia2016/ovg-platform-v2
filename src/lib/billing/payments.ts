import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { BillingPaymentKind } from '@/types/database';
import {
  chargeAuthorization,
  initializeTransaction,
  PaystackError,
  refundTransaction,
  verifyTransaction,
  type PaystackTransaction,
} from './paystack';

/**
 * Taking payments. Every payment starts as an intent in the database
 * (billing_begin_payment: what it is for, what it costs, a unique reference),
 * is made on Paystack, and is applied only after the server has checked it
 * with Paystack (billing_apply_payment, once, at the intent's own amount).
 * The webhook, the return page and the daily job all settle a payment the
 * same way, so whichever arrives first applies it and the rest find it done.
 */

/** A refusal the customer should see (no plan to renew, already paid, ...). */
export class BillingRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BillingRefusal';
  }
}

/** Postgres error codes the billing functions use for a customer-facing refusal. */
const REFUSAL_CODES = new Set(['55000', '22023', '23505', 'P0002']);

function rpcError(fn: string, error: { code?: string; message: string }): Error {
  if (error.code && REFUSAL_CODES.has(error.code)) {
    return new BillingRefusal(error.message);
  }
  return new Error(`${fn} failed: ${error.message}`);
}

const IntentSchema = z.object({
  status: z.enum(['pending', 'failed']),
  reference: z.string(),
  amount_minor: z.coerce.number().int().positive(),
  currency: z.string(),
  email: z.string(),
  authorization_code: z.string().nullable(),
  customer_code: z.string().nullable(),
});

export type PaymentIntent = z.infer<typeof IntentSchema>;

interface BeginInput {
  accountId: string;
  kind: BillingPaymentKind;
  channel: 'checkout' | 'saved_card';
  plan?: string | null;
  pack?: string | null;
}

async function beginPayment(input: BeginInput): Promise<PaymentIntent> {
  const { data, error } = await supabaseAdmin.rpc('billing_begin_payment', {
    p_account: input.accountId,
    p_kind: input.kind,
    p_channel: input.channel,
    p_plan: input.plan ?? null,
    p_pack: input.pack ?? null,
  });
  if (error) throw rpcError('billing_begin_payment', error);
  const rows = z.array(IntentSchema).length(1).safeParse(data);
  if (!rows.success) throw new Error('billing_begin_payment returned an unexpected shape');
  return rows.data[0];
}

export interface CheckoutInput {
  accountId: string;
  kind: 'subscribe' | 'renewal' | 'pack' | 'card_check';
  plan?: string | null;
  pack?: string | null;
  /** Where Paystack sends the customer back (it adds ?reference=...). */
  callbackUrl: string;
}

/** Starts a checkout on Paystack's page and returns where to send the customer. */
export async function startCheckout(input: CheckoutInput): Promise<{ url: string; reference: string }> {
  const intent = await beginPayment({ ...input, channel: 'checkout' });
  try {
    const { url } = await initializeTransaction({
      email: intent.email,
      amountMinor: intent.amount_minor,
      currency: intent.currency,
      reference: intent.reference,
      callbackUrl: input.callbackUrl,
      metadata: { account_id: input.accountId, kind: input.kind },
    });
    return { url, reference: intent.reference };
  } catch (err) {
    await failPayment(intent.reference, 'The checkout could not start', true);
    throw err;
  }
}

export type SettleOutcome =
  /** Applied now. */
  | 'applied'
  /** Applied before (a repeated webhook, or the return page after the webhook). */
  | 'already_applied'
  /** Money was taken that must go back; a refund was requested. */
  | 'refunded'
  /** The payment did not go through. */
  | 'failed'
  /** Not finished yet (the customer is still paying, or Paystack is processing). */
  | 'pending'
  /** Not one of this platform's payments. */
  | 'unknown';

const PaymentRowSchema = z.object({
  reference: z.string(),
  status: z.string(),
  created_at: z.string(),
});

const ApplyResultSchema = z.object({
  result: z.enum(['applied', 'already_applied', 'refund', 'unknown']),
});

function appliedPayload(tx: PaystackTransaction): Record<string, unknown> {
  const auth = tx.authorization;
  return {
    reference: tx.reference,
    amount_minor: tx.amount,
    currency: tx.currency,
    paid_at: tx.paid_at ?? new Date().toISOString(),
    transaction_id: String(tx.id),
    customer_code: tx.customer?.customer_code ?? null,
    authorization: auth
      ? {
          code: auth.authorization_code ?? null,
          reusable: auth.reusable === true,
          brand: auth.brand ?? null,
          last4: auth.last4 ?? null,
          exp_month: auth.exp_month != null ? String(auth.exp_month) : null,
          exp_year: auth.exp_year != null ? String(auth.exp_year) : null,
        }
      : null,
  };
}

async function failPayment(reference: string, reason: string, abandoned: boolean): Promise<void> {
  const { error } = await supabaseAdmin.rpc('billing_fail_payment', {
    p_reference: reference,
    p_reason: reason,
    p_abandoned: abandoned,
  });
  if (error) throw rpcError('billing_fail_payment', error);
}

/** Refunds a payment the database marked for refund, and records the request. */
export async function requestRefund(reference: string): Promise<boolean> {
  let status: 'requested' | 'failed';
  try {
    await refundTransaction(reference);
    status = 'requested';
  } catch (err) {
    console.error('[billing] refund not requested; the daily job retries it:', reference,
      err instanceof Error ? err.message : err);
    status = 'failed';
  }
  const { error } = await supabaseAdmin
    .from('billing_payments')
    .update({ refund_status: status })
    .eq('provider', 'paystack')
    .eq('reference', reference);
  if (error) throw new Error(`refund status not saved for ${reference}: ${error.message}`);
  return status === 'requested';
}

/** Minutes after which an unfinished payment counts as abandoned. */
async function pendingTimeoutMinutes(): Promise<number> {
  const { data, error } = await supabaseAdmin.rpc('platform_setting_int', {
    p_key: 'billing_pending_timeout_minutes',
  });
  const minutes = z.number().int().positive().safeParse(data);
  if (error || !minutes.success) {
    throw new Error('platform_settings.billing_pending_timeout_minutes could not be read');
  }
  return minutes.data;
}

/**
 * Checks a payment with Paystack and applies it, records its failure, or
 * leaves it pending. Safe to call any number of times for one reference.
 */
export async function settlePayment(reference: string, now: Date = new Date()): Promise<SettleOutcome> {
  const { data: row, error } = await supabaseAdmin
    .from('billing_payments')
    .select('reference, status, created_at')
    .eq('provider', 'paystack')
    .eq('reference', reference)
    .maybeSingle();
  if (error) throw new Error(`billing payment ${reference} could not be read: ${error.message}`);
  const payment = PaymentRowSchema.safeParse(row);
  if (!payment.success) return 'unknown';
  if (payment.data.status === 'success' || payment.data.status === 'duplicate') return 'already_applied';

  // A failed or abandoned payment is still checked: Paystack may have taken
  // the money after the platform gave up on it, and then it must be applied
  // (or refunded).
  const tx = await verifyTransaction(reference);

  if (tx?.status === 'success') {
    const { data, error: applyError } = await supabaseAdmin.rpc('billing_apply_payment', {
      p_payment: appliedPayload(tx),
    });
    if (applyError) throw rpcError('billing_apply_payment', applyError);
    const applied = ApplyResultSchema.safeParse(data);
    if (!applied.success) throw new Error('billing_apply_payment returned an unexpected shape');
    if (applied.data.result === 'refund') {
      await requestRefund(reference);
      return 'refunded';
    }
    return applied.data.result;
  }

  if (payment.data.status !== 'pending') return 'failed';

  if (tx && (tx.status === 'failed' || tx.status === 'reversed')) {
    await failPayment(reference, tx.gateway_response || tx.status, false);
    return 'failed';
  }

  const ageMinutes = (now.getTime() - new Date(payment.data.created_at).getTime()) / 60_000;
  if (ageMinutes >= (await pendingTimeoutMinutes())) {
    await failPayment(reference, tx ? `Not completed (${tx.status})` : 'Not completed', true);
    return 'failed';
  }
  return 'pending';
}

export interface SavedCardInput {
  accountId: string;
  kind: 'renewal' | 'upgrade' | 'pack';
  plan?: string | null;
  pack?: string | null;
}

/**
 * Charges the account's saved card and settles the payment. A renewal with
 * no saved card is recorded as failed by the database (it starts the grace
 * period like a declined card).
 */
export async function chargeSavedCard(input: SavedCardInput): Promise<SettleOutcome> {
  const intent = await beginPayment({ ...input, channel: 'saved_card' });
  if (intent.status === 'failed' || !intent.authorization_code) {
    if (intent.status === 'pending') {
      await failPayment(intent.reference, 'No saved card', false);
    }
    return 'failed';
  }

  try {
    await chargeAuthorization({
      email: intent.email,
      amountMinor: intent.amount_minor,
      currency: intent.currency,
      authorizationCode: intent.authorization_code,
      reference: intent.reference,
      metadata: { account_id: input.accountId, kind: input.kind },
    });
  } catch (err) {
    console.error('[billing] saved card charge answered with an error:', intent.reference,
      err instanceof Error ? err.message : err);
    // Paystack refused the request itself (a 4xx), so no transaction may
    // exist to settle from. If Paystack has none, it is a declined charge.
    // Any other error (a lost connection) leaves the payment pending for the
    // daily job to check with Paystack.
    if (err instanceof PaystackError && err.httpStatus !== null && err.httpStatus >= 400 && err.httpStatus < 500) {
      const tx = await verifyTransaction(intent.reference);
      if (!tx) {
        await failPayment(intent.reference, err.message, false);
        return 'failed';
      }
    }
  }
  return settlePayment(intent.reference);
}
