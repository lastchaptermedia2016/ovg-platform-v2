# Self-serve sign-up and onboarding

A visitor picks a plan on the homepage, signs up at `/sign-up`, sets up their
business at `/onboarding` and lands in their client console with an assistant
in **preview**. The widget only goes live on their website once a plan is
active (checkout comes in a later phase).

## The flow

| Step | Where | What happens |
| :--- | :--- | :--- |
| 1 | Homepage plan card | Links to `/sign-up?plan=<id>`. The plan key follows the visitor through every redirect. |
| 2 | `/sign-up` | Name, email, password and a terms box they must tick, or Google. A Turnstile check guards the email form. |
| 3 | Supabase Auth | The `before user created` hook refuses throwaway email domains and a sixth sign-up in an hour from one IP. |
| 4a | Confirm email **off** | The visitor is signed in at once and sent to `/onboarding?plan=<id>`. |
| 4b | Confirm email **on** | The page shows "Check your email". The link signs them in through `/api/auth/callback` and opens onboarding. |
| 5 | `/onboarding` | Business name, website and country. Calls `create_account_with_widget`, then opens `/client/dashboard`. |
| 6 | Client console | "Install on your website" shows "Activate a plan to go live" until the account is paid, then the embed code. |

A signed-in user with no client tenant who opens `/client/dashboard` is sent to
onboarding. Reseller staff are never sent there.

## The look of the pages

Sign-up and onboarding take their name, colour and logo from the **direct
reseller**: the reseller whose id is stored in
`platform_settings.direct_reseller_id`. Change that reseller's branding in the
reseller console and the pages follow. Anything the reseller leaves empty, or
everything when the setting is missing, comes from `src/config/platform-brand.ts`.

The terms box links to `PLATFORM_BRAND.legal.terms` and `.privacy`: the
`/terms` and `/privacy` pages. Their text lives in `src/config/legal/`. The
agreement is saved as `terms_accepted_at` and `terms_version` (`LEGAL_VERSION`)
in the user's metadata (`src/lib/selfserve/terms-agreement.ts`), so change
`LEGAL_VERSION` whenever the wording changes. It is saved on every way in:

- Email sign-up saves it with the account.
- Google sign-up passes `?terms=<LEGAL_VERSION>` through Google to
  `/api/auth/callback`, which saves it once the visitor is signed in.
- Anyone who reaches `/onboarding` still without it (for example Google from
  the sign-in page) ticks the box there, and it is saved before the account is
  created.

The pages show a draft notice until every owner detail in
`src/config/legal/owner.ts` (`LEGAL_OWNER`) is filled in and
`LEGAL_EFFECTIVE_DATE` is set. The billing numbers they quote
(`LEGAL_BILLING_RULES`) are checked against the billing migration's seeds by
`src/config/legal/__tests__/legal.test.ts`, and the provider list in the
privacy policy is checked against the code. A change to grace, suspension,
retention or pack validity, or a new provider that receives personal
information, needs the legal text updated in the same change.

## Database pieces (migration `20261223190000_selfserve_signup.sql`)

- `create_account_with_widget(name, domain, country)`: creates the direct
  billing account (status `unpaid`, ZAR for ZA, USD elsewhere), the owner
  membership and one tenant with its website as the allowed domain. A second
  call returns the existing account. It refuses until the email is confirmed
  and raises a clear error when `direct_reseller_id` is missing.
- `hook_before_user_created(event)`: the Supabase Auth hook. Throwaway domains
  live in `blocked_email_domains` (add more with a plain insert). The hourly
  limit per IP is `platform_settings.signup_ip_hourly_limit` (default 5).
- `widget_is_live(tenant)`: false for an unpaid, suspended or ended self-serve
  account. The public widget page then renders nothing (and shrinks the
  iframe) unless the viewer is signed in to that account.
- The tenant slug trigger now adds a short suffix when a slug is taken, so two
  clients with the same business name can both be created.

## One-time setup

Do these in order. Steps 3 and 4 go together: with CAPTCHA on in Supabase and
no site key in Vercel, every password sign-in fails.

1. **Run the migration** in the Supabase SQL editor, then the direct reseller
   setting (`phase3-direct-reseller.sql`).
2. **Turn on the sign-up hook**: Supabase dashboard > Authentication > Hooks >
   Add hook > *Before User Created* > Postgres > schema `public`, function
   `hook_before_user_created`.
3. **Cloudflare Turnstile**: Cloudflare dashboard > Turnstile > Add widget.
   Hostnames: `ovg-platform-v2.vercel.app` and `localhost` (add your own domain
   later). Mode: Managed. Keep the site key and the secret key.
4. **Vercel**: add `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (the site key) to
   Production and Preview, and redeploy. Then **Supabase** > Authentication >
   Attack Protection (Bot and Abuse Protection) > Enable CAPTCHA protection >
   Turnstile, and paste the **secret** key there. The secret never goes in
   Vercel or the repo.
5. Keep **Confirm email** off until Resend is set up on your own domain. Turn
   it on before real customers sign up (see the note below).

### Local work and CI

Leave `NEXT_PUBLIC_TURNSTILE_SITE_KEY` unset locally while CAPTCHA is off in
your local Supabase, and the forms run without a check. To try the check,
use Cloudflare's test keys, which always pass:

| Key | Value |
| :--- | :--- |
| Site key (`.env.local`) | `1x00000000000000000000AA` |
| Secret key (local Supabase CAPTCHA) | `1x0000000000000000000000000000000AA` |

## Things to know

- With Confirm email off, anyone can register any address. A reseller who
  later creates a client with that address links the stranger's login to the
  client (the email-link trigger trusts a confirmed address). Turn Confirm
  email on before real clients.
- Preview stops the widget from loading on websites. It does not yet cap the
  chat API for unpaid accounts; usage caps arrive with billing.
- `allowed_domains` is stored for the customer's website but not yet enforced
  by the widget.
