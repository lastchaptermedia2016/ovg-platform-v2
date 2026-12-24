# Paystack billing

How the widget's monthly plans and top-up packs are charged in South Africa.
Accounts billed elsewhere see a waitlist until international billing (Paddle)
is added. Reseller-managed accounts are never charged here.

## Design

The platform runs the billing cycle itself and uses Paystack only to take
payments. It does **not** use Paystack's Subscriptions or Plans.

- **First payment**: Paystack's checkout (`POST /transaction/initialize`,
  cards only). The card's reusable authorization is saved on the account.
- **Renewals, retries, upgrades and packs**: the server charges the saved card
  (`POST /transaction/charge_authorization`).
- **Every payment** is checked with `GET /transaction/verify/:reference` before
  it is applied. A webhook, the return page and the daily job all settle a
  payment the same way, so whichever arrives first applies it.

Why not Paystack Subscriptions: the plan's rules (7 days of grace, retries on
days 1, 3 and 6, suspension, a prorated upgrade charged at once, a downgrade
at renewal) can't be enforced when Paystack decides when to retry, and
running two state machines invites double charges. `plan_prices.provider_price_ref`
stays unused.

## Money safety

- Every payment starts as an intent in `billing_payments` with a unique
  reference (`lc_<kind>_<uuid>`) and a **purpose** (for example
  `period:<generation>:<period start>`). A purpose can be paid once.
- The amount always comes from the database's price list, never from the
  browser or Paystack metadata. A verified payment whose amount or currency
  differs from its intent is refunded, never applied.
- A second payment for the same purpose (two tabs, a double click) is marked
  `duplicate` and refunded. A saved card can't be charged twice at once for the
  same purpose.
- Refunds are requested with `POST /refund`. One that fails is retried daily.

## Lifecycle

| From | Event | To |
| --- | --- | --- |
| unpaid / ended | checkout paid | active (new cycle from the payment day) |
| active | period ends, card charged | active (next period) |
| active | period ends, charge declined | past_due: grace 7 days, retries days 1, 3, 6 |
| past_due | a retry or a checkout payment succeeds | active (same cycle) |
| past_due | grace over | suspended (widget offline) |
| suspended | paid at checkout | active (new cycle from the payment day) |
| suspended | 30 days unpaid | ended |
| active | cancelled | ending (live until the period ends, no charge) |
| ending | period ends | ended |
| ended | 90 days | data deleted (only while `billing_purge_enabled` is true) |

Upgrades start at once; the saved card pays the prorated difference for the
rest of the period (below `billing_min_charge_minor` the switch is free).
Downgrades start at the next renewal, and are refused while the account has
more widgets than the new plan allows.

Usage periods follow the subscription's own cycle (`usage_period_bounds`),
not the calendar month.

## Settings (`platform_settings`)

| Key | Default | Meaning |
| --- | --- | --- |
| billing_grace_days | 7 | days a past-due widget stays live |
| billing_retry_days | [1,3,6] | days after the failed renewal to retry the card |
| billing_suspend_days | 30 | days suspended before the plan ends |
| billing_retention_days | 90 | days after the end before data is deleted |
| billing_checkout_countries | ["ZA"] | countries that can pay with Paystack |
| billing_min_charge_minor | 500 | smallest upgrade charge (cents) |
| billing_card_check_minor | 500 | the refunded charge that saves a new card |
| billing_pending_timeout_minutes | 30 | when an unfinished payment counts as abandoned |
| billing_purge_enabled | false | false: the daily job only reports what it would delete |

## Webhook

`POST /api/billing/webhook/paystack`

- The `Paystack-Signature` header (`t=<unix>,v1=<signature>`) is HMAC-SHA512 of
  `<t>.<raw body>` with the webhook signing secret, within 5 minutes; several
  `v1` values are accepted while a secret is rotated. The older
  `X-Paystack-Signature` (HMAC-SHA512 of the body with the secret key) is
  accepted too. Anything else gets 401.
- Paystack sends no event id, so each event is stored once under
  `<event>:<reference>:<sha256 of body>` in `billing_events`.
- The handler answers 200 at once and handles the event after the response.
  Only `charge.success` is acted on, by verifying the payment with Paystack.
  Events whose handling failed are retried by the daily job.
- Paystack allows one webhook URL per business and mode. Use a Paystack
  business of its own for the platform, so other shops' webhooks are not
  replaced.

## Daily job

`GET /api/cron/billing` (Vercel Cron, `Authorization: Bearer $CRON_SECRET`),
daily at 06:00 UTC:

1. lifecycle: past due beyond grace to suspended; ended plans;
2. renewals and retries due: charge the saved card;
3. payments left unfinished: check them with Paystack;
4. webhook events whose handling failed: handle again;
5. refunds not yet requested: request them;
6. queued billing emails: send (they wait while no email provider is set up);
7. data of plans ended 90 days ago: delete, or report only.

On Vercel's Hobby plan crons run once a day, so a renewal is charged on the
day its period ends, at 06:00 UTC.

## Environment

| Variable | Where it comes from |
| --- | --- |
| PAYSTACK_SECRET_KEY | Paystack Dashboard, Settings, API Keys & Webhooks (test key while testing) |
| PAYSTACK_WEBHOOK_SECRET | Paystack Dashboard, the webhook's signing secret (`whsec_…`) |
| CRON_SECRET | any long random string; Vercel sends it to the cron route |

## Console

The client console's **Your plan** card lists the plans and packs from the
database, sends the owner to Paystack's checkout, and shows the renewal date,
the saved card, a failed payment and its next retry, and a suspension. Only
the account's owner can pay or change the plan. Paystack returns to
`/client/billing/return`, which asks the server to verify the payment.

## Paystack references

- Accept payments: https://paystack.com/docs/payments/accept-payments/
- Recurring charges: https://paystack.com/docs/payments/recurring-charges/
- Verify payments: https://paystack.com/docs/payments/verify-payments/
- Webhooks: https://paystack.com/docs/payments/webhooks/
- Refunds: https://paystack.com/docs/api/refund/
- Test cards: https://paystack.com/docs/payments/test-payments/
