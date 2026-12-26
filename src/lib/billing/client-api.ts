'use client';

import { z } from 'zod';
import { createClient } from '@/lib/supabase/client';

/**
 * Browser calls to the billing routes, signed in with the console's session.
 * Types here mirror the routes' JSON; the server stays the source of truth.
 */

const PlanOptionSchema = z.object({
  key: z.string(),
  name: z.string(),
  amountMinor: z.number().nullable(),
  conversations: z.number(),
  voiceMinutes: z.number(),
  widgets: z.number(),
  websitesPerWidget: z.number(),
});

const PackOptionSchema = z.object({
  key: z.string(),
  name: z.string(),
  amountMinor: z.number().nullable(),
  validityDays: z.number(),
});

const ViewerSchema = z.object({
  /** 'member' of the billing account, or reseller 'staff' looking in. */
  viewer: z.enum(['member', 'staff']),
  /** The reseller the tenant buys from (resellers.name), if known. */
  providerName: z.string().nullable(),
});

const PlanStateSchema = ViewerSchema.extend({
  view: z.literal('plan'),
  status: z.string(),
  managed: z.boolean(),
  isOwner: z.boolean(),
  currency: z.string().nullable(),
  countryCode: z.string().nullable(),
  countryEditable: z.boolean(),
  checkoutAllowed: z.boolean(),
  planKey: z.string().nullable(),
  card: z.object({
    brand: z.string().nullable(),
    last4: z.string().nullable(),
    exp: z.string().nullable(),
    saved: z.boolean(),
  }),
  subscription: z
    .object({
      plan_key: z.string(),
      amount_minor: z.number(),
      currency: z.string(),
      current_period_start: z.string(),
      current_period_end: z.string(),
      cancel_at_period_end: z.boolean(),
      scheduled_plan_key: z.string().nullable(),
      grace_until: z.string().nullable(),
      next_retry_at: z.string().nullable(),
      suspended_at: z.string().nullable(),
      ended_at: z.string().nullable(),
    })
    .nullable(),
  suspendedEndsAt: z.string().nullable(),
  plans: z.array(PlanOptionSchema),
  packs: z.array(PackOptionSchema),
});

/** A reseller looks after this plan (a managed account, or no account yet). */
const ManagedStateSchema = ViewerSchema.extend({ view: z.literal('managed') });

const StateSchema = z.discriminatedUnion('view', [PlanStateSchema, ManagedStateSchema]);

export type BillingPlanOption = z.infer<typeof PlanOptionSchema>;
export type BillingPackOption = z.infer<typeof PackOptionSchema>;
export type BillingStateView = z.infer<typeof PlanStateSchema>;
export type BillingCardState = z.infer<typeof StateSchema>;

export class BillingApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'BillingApiError';
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await createClient().auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function read<T>(res: Response, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : 'Something went wrong. Please try again.';
    throw new BillingApiError(message, res.status);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BillingApiError('Unexpected answer from the server. Please reload.', res.status);
  return parsed.data;
}

export async function getBillingState(tenantId: string): Promise<BillingCardState> {
  const res = await fetch(`/api/billing/state?tenantId=${encodeURIComponent(tenantId)}`, {
    headers: await authHeaders(),
    cache: 'no-store',
  });
  return read(res, StateSchema);
}

export async function postBilling<T>(
  path: string,
  body: Record<string, unknown>,
  schema: z.ZodType<T>,
): Promise<{ status: number; data: T }> {
  const res = await fetch(`/api/billing/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await read(res, schema) };
}

export async function confirmPayment(reference: string): Promise<{ outcome: string }> {
  const res = await fetch(`/api/billing/confirm?reference=${encodeURIComponent(reference)}`, {
    headers: await authHeaders(),
    cache: 'no-store',
  });
  return read(res, z.object({ outcome: z.string() }));
}

export function formatPrice(amountMinor: number | null, currency: string | null): string {
  if (amountMinor === null || !currency) return '';
  const locale = currency === 'ZAR' ? 'en-ZA' : 'en-US';
  return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 2 })
    .format(amountMinor / 100)
    .replace('ZAR', 'R');
}

export function formatDay(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
}
