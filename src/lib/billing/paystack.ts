import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Paystack's API, used only to move money: start a checkout, charge a saved
 * card, check a payment, refund it, and check a webhook's signature. What a
 * payment is for and what it costs is decided by the database
 * (billing_payments), never by anything Paystack or the browser sends.
 *
 * Endpoints and fields: docs/billing/PAYSTACK.md.
 */

const PAYSTACK_API = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 20_000;

export class PaystackError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number | null,
  ) {
    super(message);
    this.name = 'PaystackError';
  }
}

function secretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!key) {
    throw new PaystackError('PAYSTACK_SECRET_KEY is not set', null);
  }
  return key;
}

const EnvelopeSchema = z.object({
  status: z.boolean(),
  message: z.string().optional().default(''),
  data: z.unknown().optional(),
});

async function paystackRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  schema: z.ZodType<T>,
  body?: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(`${PAYSTACK_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new PaystackError(`Paystack answered ${response.status} without JSON`, response.status);
  }
  const envelope = EnvelopeSchema.safeParse(json);
  if (!response.ok || !envelope.success || !envelope.data.status) {
    const message = envelope.success && envelope.data.message ? envelope.data.message : `HTTP ${response.status}`;
    throw new PaystackError(message, response.status);
  }
  const data = schema.safeParse(envelope.data.data);
  if (!data.success) {
    throw new PaystackError(`Unexpected Paystack response from ${path}`, response.status);
  }
  return data.data;
}

// ── Transactions ────────────────────────────────────────────────────────────

const NumberOrString = z.union([z.number(), z.string()]);

const AuthorizationSchema = z.object({
  authorization_code: z.string().nullish(),
  reusable: z.boolean().nullish(),
  brand: z.string().nullish(),
  last4: z.string().nullish(),
  exp_month: NumberOrString.nullish(),
  exp_year: NumberOrString.nullish(),
});

const TransactionSchema = z.object({
  id: z.number(),
  status: z.string(),
  reference: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  paid_at: z.string().nullish(),
  gateway_response: z.string().nullish(),
  customer: z.object({ customer_code: z.string().nullish() }).nullish(),
  authorization: AuthorizationSchema.nullish(),
});

export type PaystackTransaction = z.infer<typeof TransactionSchema>;

const InitializeSchema = z.object({
  authorization_url: z.string().url(),
  access_code: z.string(),
  reference: z.string(),
});

export interface InitializeTransactionInput {
  email: string;
  amountMinor: number;
  currency: string;
  reference: string;
  callbackUrl: string;
  /** Shown in Paystack's dashboard; never read back for amounts or plans. */
  metadata: Record<string, string>;
}

/**
 * Starts a checkout on Paystack's page. Card only: a card payment leaves an
 * authorization the server can charge again for renewals.
 */
export async function initializeTransaction(input: InitializeTransactionInput): Promise<{ url: string }> {
  const data = await paystackRequest('POST', '/transaction/initialize', InitializeSchema, {
    email: input.email,
    amount: input.amountMinor,
    currency: input.currency,
    reference: input.reference,
    callback_url: input.callbackUrl,
    channels: ['card'],
    metadata: JSON.stringify(input.metadata),
  });
  if (data.reference !== input.reference) {
    throw new PaystackError('Paystack started a checkout with another reference', null);
  }
  return { url: data.authorization_url };
}

/** The payment as Paystack has it, or null when Paystack has no such reference. */
export async function verifyTransaction(reference: string): Promise<PaystackTransaction | null> {
  try {
    return await paystackRequest('GET', `/transaction/verify/${encodeURIComponent(reference)}`, TransactionSchema);
  } catch (err) {
    if (err instanceof PaystackError && (err.httpStatus === 400 || err.httpStatus === 404)
        && /not found/i.test(err.message)) {
      return null;
    }
    throw err;
  }
}

export interface ChargeAuthorizationInput {
  email: string;
  amountMinor: number;
  currency: string;
  authorizationCode: string;
  reference: string;
  metadata: Record<string, string>;
}

/**
 * Charges a saved card. The answer is not trusted on its own: the caller
 * checks the payment with verifyTransaction before applying it.
 */
export async function chargeAuthorization(input: ChargeAuthorizationInput): Promise<void> {
  await paystackRequest('POST', '/transaction/charge_authorization', z.unknown(), {
    email: input.email,
    amount: input.amountMinor,
    currency: input.currency,
    authorization_code: input.authorizationCode,
    reference: input.reference,
    metadata: JSON.stringify(input.metadata),
  });
}

/** Refunds a payment in full. */
export async function refundTransaction(reference: string): Promise<void> {
  await paystackRequest('POST', '/refund', z.unknown(), { transaction: reference });
}

// ── Webhooks ────────────────────────────────────────────────────────────────

/** How far a signed webhook's timestamp may be from now. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export type SignatureCheck = { ok: true; scheme: 'v1' | 'legacy' } | { ok: false; reason: string };

export interface SignatureInput {
  rawBody: string;
  /** The Paystack-Signature header: t=<unix seconds>,v1=<signature>[,v1=...] */
  signatureHeader: string | null;
  /** The older X-Paystack-Signature header: HMAC-SHA512 of the body. */
  legacyHeader: string | null;
  /** The webhook signing secret (whsec_...), for Paystack-Signature. */
  signingSecret: string | null;
  /** The secret key, for X-Paystack-Signature. */
  secretKey: string | null;
  nowSeconds: number;
}

function hexEqual(expectedHex: string, givenHex: string): boolean {
  const given = givenHex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(given) || given.length !== expectedHex.length) return false;
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(given, 'hex'));
}

/**
 * Checks that a webhook came from Paystack. The signed header is preferred:
 * HMAC-SHA512 over "<t>.<raw body>" with the signing secret, within five
 * minutes, any of several v1 signatures (Paystack sends two while a secret is
 * rotated). The older header, HMAC-SHA512 of the raw body with the secret
 * key, is accepted too while Paystack still sends it.
 */
export function verifyPaystackSignature(input: SignatureInput): SignatureCheck {
  if (input.signatureHeader && input.signingSecret) {
    let timestamp: number | null = null;
    const signatures: string[] = [];
    for (const part of input.signatureHeader.split(',')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const key = part.slice(0, eq).trim();
      const value = part.slice(eq + 1).trim();
      if (key === 't' && /^\d+$/.test(value)) timestamp = Number(value);
      // A v1 value may carry the signing key's id before a colon.
      if (key === 'v1') signatures.push(value.slice(value.lastIndexOf(':') + 1));
    }
    if (timestamp !== null && signatures.length > 0) {
      if (Math.abs(input.nowSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS) {
        return { ok: false, reason: 'stale timestamp' };
      }
      const expected = createHmac('sha512', input.signingSecret)
        .update(`${timestamp}.${input.rawBody}`)
        .digest('hex');
      if (signatures.some((s) => hexEqual(expected, s))) {
        return { ok: true, scheme: 'v1' };
      }
      return { ok: false, reason: 'signature mismatch' };
    }
  }

  if (input.legacyHeader && input.secretKey) {
    const expected = createHmac('sha512', input.secretKey).update(input.rawBody).digest('hex');
    return hexEqual(expected, input.legacyHeader)
      ? { ok: true, scheme: 'legacy' }
      : { ok: false, reason: 'signature mismatch' };
  }

  return { ok: false, reason: 'no signature' };
}

const WebhookEventSchema = z.object({
  event: z.string().min(1),
  data: z
    .object({
      id: NumberOrString.nullish(),
      reference: z.string().nullish(),
    })
    .passthrough(),
});

export interface PaystackWebhookEvent {
  type: string;
  /** Paystack sends no event id: the type, the object and a hash of the body. */
  key: string;
  reference: string | null;
  payload: unknown;
}

/** Reads a webhook body; null when it is not a Paystack event. */
export function parsePaystackEvent(rawBody: string): PaystackWebhookEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const event = WebhookEventSchema.safeParse(json);
  if (!event.success) return null;
  const hash = createHash('sha256').update(rawBody).digest('hex');
  const object = event.data.data.reference ?? (event.data.data.id != null ? String(event.data.data.id) : '');
  return {
    type: event.data.event,
    key: `${event.data.event}:${object}:${hash}`,
    reference: event.data.data.reference ?? null,
    payload: json,
  };
}
