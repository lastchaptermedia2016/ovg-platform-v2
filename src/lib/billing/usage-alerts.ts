import { after } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getEmailSender, type EmailSender } from '@/lib/email';
import {
  usage100Email,
  usage80Email,
  type UsageEmailData,
} from '@/lib/email/templates';
import type { UsageMetricKey } from '@/types/database';
import { TENANT_PROVIDER_EMBED, providerBrandFromRow, type ProviderBrand } from '@/lib/branding/provider-brand';
import { getEntitlements } from './entitlements';
import type { UsageAlert } from './usage';

/**
 * The 80% and 100% usage emails to an account's owner.
 *
 * record_usage claims an alert once per metric per period. When the email
 * cannot be sent (no email provider set up yet, or the provider refuses it),
 * the claim is released so the next recorded usage tries again; nothing is
 * lost while email is being set up.
 */

/** Where the email's button leads: the client console, on the app's own origin. */
export const CONSOLE_PATH = '/client/dashboard';

export interface UsageAlertJob {
  accountId: string;
  metric: UsageMetricKey;
  alert: UsageAlert;
  /** The app's origin (from the request that recorded the usage). */
  appOrigin: string;
}

/**
 * The locale an account's emails are written in. Accounts store a country,
 * not a locale, so dates and numbers follow English as written there. Usage
 * periods are UTC months, so dates are shown in UTC.
 */
export function accountEmailLocale(countryCode: string | null): { locale: string; timeZone: string } {
  const country = countryCode?.trim().toUpperCase() ?? '';
  return { locale: /^[A-Z]{2}$/.test(country) ? `en-${country}` : 'en', timeZone: 'UTC' };
}

const AccountRowSchema = z.object({
  id: z.string(),
  billing_email: z.string().nullable(),
  owner_user_id: z.string().nullable(),
  country_code: z.string().nullable(),
});

export type AccountRow = z.infer<typeof AccountRowSchema>;

export async function readAccount(accountId: string): Promise<AccountRow> {
  const { data, error } = await supabaseAdmin
    .from('billing_accounts')
    .select('id, billing_email, owner_user_id, country_code')
    .eq('id', accountId)
    .maybeSingle();
  if (error || !data) {
    throw new Error(`billing account ${accountId} could not be read: ${error?.message ?? 'not found'}`);
  }
  const row = AccountRowSchema.safeParse(data);
  if (!row.success) {
    throw new Error(`billing account ${accountId} has an unexpected shape`);
  }
  return row.data;
}

/** The account's owner: the billing email, else the owner's login email. */
export async function ownerAddress(account: AccountRow): Promise<string> {
  if (account.billing_email?.trim()) return account.billing_email.trim();
  if (!account.owner_user_id) {
    throw new Error(`billing account ${account.id} has no billing email and no owner`);
  }
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(account.owner_user_id);
  const email = data?.user?.email;
  if (error || !email) {
    throw new Error(`the owner of billing account ${account.id} has no email address`);
  }
  return email;
}

const TenantProviderSchema = z.object({ provider: z.unknown() });

/** The brand the account's customer knows: the reseller of its widgets. */
export async function accountBrand(accountId: string): Promise<ProviderBrand> {
  const { data, error } = await supabaseAdmin
    .from('tenants')
    .select(TENANT_PROVIDER_EMBED)
    .eq('billing_account_id', accountId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  const provider = TenantProviderSchema.safeParse(data);
  const brand = !error && provider.success ? providerBrandFromRow(provider.data.provider) : null;
  if (!brand) {
    throw new Error(`billing account ${accountId} has no reseller to brand its email`);
  }
  return brand;
}

/** Sends one usage alert. Throws when the email could not be sent. */
export async function sendUsageAlert(job: UsageAlertJob, sender: EmailSender = getEmailSender()): Promise<void> {
  const [account, entitlements, brand] = await Promise.all([
    readAccount(job.accountId),
    getEntitlements(job.accountId),
    accountBrand(job.accountId),
  ]);
  const usage = entitlements.usage[job.metric];
  if (usage.included === null || !entitlements.periodEnd || !entitlements.periodStart) {
    throw new Error(`billing account ${job.accountId} is not capped; no usage alert applies`);
  }

  const data: UsageEmailData = {
    ...accountEmailLocale(account.country_code),
    brand,
    recipientName: null,
    planName: entitlements.planName ?? entitlements.planKey ?? 'current',
    metric: job.metric,
    used: usage.used,
    included: usage.included,
    periodEnd: entitlements.periodEnd,
    billingUrl: new URL(CONSOLE_PATH, job.appOrigin).toString(),
  };
  const email = job.alert === 'hundred' ? usage100Email(data) : usage80Email(data);
  const tag = job.alert === 'hundred' ? 'usage-100' : 'usage-80';

  await sender.send({
    to: await ownerAddress(account),
    subject: email.subject,
    html: email.html,
    text: email.text,
    tags: [tag],
    idempotencyKey: `${tag}:${job.accountId}:${job.metric}:${entitlements.periodStart}`,
  });
}

/** Sends the alert; on failure, logs it and releases the claim so it is retried. */
export async function deliverUsageAlert(job: UsageAlertJob): Promise<void> {
  try {
    await sendUsageAlert(job);
  } catch (err) {
    console.error('[usage] usage alert email not sent; it will be retried:', err instanceof Error ? err.message : err);
    const { error } = await supabaseAdmin.rpc('release_usage_alert', {
      p_account: job.accountId,
      p_metric: job.metric,
      p_alert: job.alert,
    });
    if (error) {
      console.error('[usage] release_usage_alert failed:', error.message);
    }
  }
}

/** Sends the alert after the response, so the visitor never waits for email. */
export function scheduleUsageAlert(job: UsageAlertJob): void {
  after(() => deliverUsageAlert(job));
}
