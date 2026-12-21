# Email

The app sends two kinds of email, through the same provider:

| Kind | Sent by | Examples |
| :--- | :--- | :--- |
| Auth email | Supabase Auth, over custom SMTP | Confirm your email, reset password, magic link |
| App email | `src/lib/email` (provider HTTP API) | Welcome, usage at 80% and 100%, payment and subscription notices |

The provider is **Resend**. Both kinds go out from your own verified domain.

## App email: environment variables

Set these in Vercel (Production and Preview) and in `.env.local` for local work. They are server-only: never prefix them with `NEXT_PUBLIC_`.

| Variable | Value | Example |
| :--- | :--- | :--- |
| `EMAIL_PROVIDER` | The provider name. Only `resend` is supported today. | `resend` |
| `EMAIL_FROM` | Sender, bare or with a display name, on your verified domain. | `Lastchapter Digital <hello@mail.example.co.za>` |
| `EMAIL_API_KEY` | A Resend API key with **Sending access** only, limited to your sending domain. | `re_...` |

Missing or invalid values do not break the build or the import: `getEmailSender().send()` throws `EmailConfigError` naming the missing variables, at the moment an email is sent.

## Using the library

```ts
import { brandFromReseller, getEmailSender, usage80Email } from '@/lib/email';

const email = usage80Email({
  brand: brandFromReseller(reseller), // name, colour and logo come from the database
  locale: 'en-ZA',
  timeZone: 'Africa/Johannesburg',
  recipientName: owner.first_name,
  planName: plan.name,
  metric: 'conversation',
  used: counter.used,
  included: plan.included_conversations,
  periodEnd: subscription.current_period_end,
  billingUrl: `${appUrl}/client/billing`,
});

await getEmailSender().send({
  to: account.billing_email,
  ...email,
  tags: ['usage-80'],
  idempotencyKey: `usage-80:${account.id}:${counter.period_start}:conversation`,
});
```

- Templates: `welcomeEmail`, `usage80Email`, `usage100Email`, `paymentSucceededEmail`, `paymentFailedEmail`, `subscriptionEndingEmail`, `subscriptionEndedEmail`. Each returns `{ subject, html, text }`.
- Every value is escaped, and buttons accept only absolute http(s) links.
- The brand is always passed in. Self-serve customers get the platform's own reseller brand; reseller-managed customers get their reseller's.
- Pass an `idempotencyKey` for anything a retry or a repeated webhook could send twice. Resend keeps keys for 24 hours.
- Nothing calls the library yet. Routes and jobs wire it in from phase 3 onwards.

## Setup steps (once)

### 1. Verify your sending domain in Resend

1. Sign up at resend.com and open **Domains**, then **Add Domain**.
2. Use a subdomain you keep for sending, such as `mail.your-domain.co.za`, so a deliverability problem never touches your main domain's mail.
3. Add the DNS records Resend shows (SPF, DKIM and the MX record for bounces) at your DNS host, then press **Verify**. It can take a few minutes to a few hours.
4. Add a DMARC record for the domain if you don't have one, for example `v=DMARC1; p=none;` as a TXT record on `_dmarc`.
5. Under the domain's settings, keep **click tracking** off. Tracking rewrites links, which can break Supabase's confirmation links.

### 2. Create two API keys

In **API Keys**, create two keys, both with **Sending access** and limited to the domain above:

- `supabase-auth`: used only as the SMTP password in Supabase.
- `ovg-app`: used only as `EMAIL_API_KEY` in Vercel.

Two keys let you rotate or revoke one without breaking the other.

### 3. Set Resend as custom SMTP in Supabase Auth

In the Supabase dashboard: **Authentication**, then **Emails** (shown as Notifications > Email in some versions), then **SMTP Settings**. Turn on custom SMTP and enter:

| Field | Value |
| :--- | :--- |
| Sender email | An address on your verified domain, e.g. `no-reply@mail.your-domain.co.za` |
| Sender name | Your brand name |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | The `supabase-auth` API key |

Save. Then open **Authentication > Rate Limits** and check the email limit: with custom SMTP set from the dashboard it starts at 30 emails an hour. Raise it to what your sign-up volume needs.

### 4. Turn on Confirm email

In **Authentication > Sign In / Providers > Email**, turn on **Confirm email**. New users then have to click the link in their inbox before they can sign in. Check that **URL Configuration** lists your production URL as the Site URL and allows `https://<your-domain>/api/auth/callback` as a redirect URL.

### 5. Check it

- Sign up with a test address and confirm the email arrives from your domain and the link signs you in.
- In Resend's **Emails** log, the message shows as delivered.
