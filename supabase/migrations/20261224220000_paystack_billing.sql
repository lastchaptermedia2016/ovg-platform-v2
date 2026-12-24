-- ============================================================================
-- Self-serve phase 6: paid plans with Paystack (South Africa)
-- ============================================================================
--
-- How billing works:
--   * The first payment is a Paystack checkout (card only, so the card can be
--     charged again). It saves the card's authorization on the account.
--   * Renewals, retries, upgrades and pack purchases charge that saved card
--     from the server (Paystack's charge_authorization). The billing cycle,
--     grace period, retries and plan changes are kept here, in one place, not
--     in a Paystack subscription. Paystack only moves the money.
--   * Every payment is first written to billing_payments as an intent: what
--     it is for, its amount (from the plan or pack catalogue, never from the
--     browser or the webhook) and a unique reference. A payment is applied
--     only after the server has verified it with Paystack, and only once.
--
-- Account status (billing_accounts.status):
--   unpaid    -> active      first payment
--   active    -> past_due    a renewal charge failed; the widget stays live
--   past_due  -> active      a retry or a payment by the customer succeeded
--   past_due  -> suspended   still unpaid when the grace period ends
--   suspended -> active      the customer paid (a new billing cycle starts)
--   suspended -> ended       still unpaid billing_suspend_days later
--   active    -> ending      cancelled; stays live to the end of the period
--   ending    -> active      cancellation undone before the period ended
--   ending    -> ended       the period ended
--   ended     -> active      subscribed again
-- Ended accounts' data is deleted billing_retention_days after the end
-- (billing_purge_ended). Reseller-managed accounts are never billed here.
--
-- The nightly data deletion only reports until billing_purge_enabled is true.
--
-- Every number (grace days, retry days, suspension days, retention days, the
-- countries that may check out, the smallest charge) is a platform setting.
--
-- Re-runnable: tables and columns are created only when missing, functions
-- are replaced, seed rows are inserted only when missing.
-- ============================================================================

-- ── 1. Settings ────────────────────────────────────────────────────────────

insert into public.platform_settings (key, value)
values
  ('billing_grace_days', '7'::jsonb),
  ('billing_retry_days', '[1, 3, 6]'::jsonb),
  ('billing_suspend_days', '30'::jsonb),
  ('billing_retention_days', '90'::jsonb),
  ('billing_checkout_countries', '["ZA"]'::jsonb),
  ('billing_min_charge_minor', '500'::jsonb),
  ('billing_card_check_minor', '500'::jsonb),
  ('billing_pending_timeout_minutes', '30'::jsonb),
  -- Deleting ended accounts' data cannot be undone, so the nightly job only
  -- reports what it would delete until this is set to true.
  ('billing_purge_enabled', 'false'::jsonb)
on conflict (key) do nothing;

-- ── 2. Tables ──────────────────────────────────────────────────────────────

-- The saved card shown to the customer (never the authorization code).
alter table public.billing_accounts
  add column if not exists card_brand text,
  add column if not exists card_last4 text,
  add column if not exists card_exp text,
  add column if not exists purged_at timestamptz;

create unique index if not exists billing_accounts_provider_customer_key
  on public.billing_accounts(provider, provider_customer_id)
  where provider is not null and provider_customer_id is not null;

-- One row per account: its paid plan and billing cycle.
create table if not exists public.billing_subscriptions (
  account_id uuid primary key references public.billing_accounts(id) on delete cascade,
  -- Counts subscriptions: a new one starts after the previous one ended.
  generation integer not null default 1,
  plan_key text not null references public.plans(key),
  currency text not null,
  amount_minor bigint not null,
  -- Billing periods run monthly from the anchor (anchor + n months, UTC).
  period_anchor timestamptz not null,
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  -- A downgrade waiting for the next renewal.
  scheduled_plan_key text references public.plans(key),
  past_due_since timestamptz,
  grace_until timestamptz,
  retry_count integer not null default 0,
  next_retry_at timestamptz,
  suspended_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_subscriptions_currency_check check (currency in ('ZAR', 'USD')),
  constraint billing_subscriptions_amount_check check (amount_minor > 0),
  constraint billing_subscriptions_period_check check (current_period_end > current_period_start)
);

create index if not exists idx_billing_subscriptions_period_end
  on public.billing_subscriptions(current_period_end) where ended_at is null;

-- Packs: one-off top-ups of conversations or voice minutes.
create table if not exists public.billing_packs (
  key text primary key,
  name text not null,
  metric text not null,
  quantity bigint not null,
  validity_days integer not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint billing_packs_metric_check check (metric in ('conversation', 'voice_second')),
  constraint billing_packs_quantity_check check (quantity > 0 and validity_days > 0)
);

create table if not exists public.billing_pack_prices (
  pack_key text not null references public.billing_packs(key) on delete cascade,
  currency text not null,
  amount_minor bigint not null,
  is_active boolean not null default true,
  primary key (pack_key, currency),
  constraint billing_pack_prices_currency_check check (currency in ('ZAR', 'USD')),
  constraint billing_pack_prices_amount_check check (amount_minor > 0)
);

insert into public.billing_packs (key, name, metric, quantity, validity_days, sort_order)
values
  ('conversations_1000', '1,000 conversations', 'conversation', 1000, 365, 1),
  ('voice_100', '100 voice minutes', 'voice_second', 6000, 365, 2)
on conflict (key) do nothing;

insert into public.billing_pack_prices (pack_key, currency, amount_minor)
values
  ('conversations_1000', 'ZAR', 49900), ('conversations_1000', 'USD', 2800),
  ('voice_100', 'ZAR', 14900), ('voice_100', 'USD', 900)
on conflict (pack_key, currency) do nothing;

-- Every payment the platform asks for, from intent to outcome.
create table if not exists public.billing_payments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.billing_accounts(id) on delete restrict,
  provider text not null,
  reference text not null,
  -- subscribe: first payment; renewal: a billing period (also a retry or a
  -- customer's late payment); upgrade: the prorated difference; pack: a top-up;
  -- card_check: a small charge that saves a new card, refunded at once.
  kind text not null,
  -- checkout: the customer pays on Paystack's page; saved_card: the server
  -- charges the saved card.
  channel text not null,
  -- What the payment buys. Two successful payments for one purpose are a
  -- double payment; the second is refunded.
  purpose text not null,
  status text not null default 'pending',
  amount_minor bigint not null,
  currency text not null,
  plan_key text references public.plans(key),
  pack_key text references public.billing_packs(key),
  -- The start of the billing period a renewal pays for.
  period_start timestamptz,
  provider_transaction_id text,
  failure_reason text,
  refund_status text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint billing_payments_kind_check
    check (kind in ('subscribe', 'renewal', 'upgrade', 'pack', 'card_check')),
  constraint billing_payments_channel_check check (channel in ('checkout', 'saved_card')),
  constraint billing_payments_status_check
    check (status in ('pending', 'success', 'failed', 'abandoned', 'duplicate')),
  constraint billing_payments_refund_check
    check (refund_status is null or refund_status in ('needed', 'requested', 'failed')),
  constraint billing_payments_amount_check check (amount_minor > 0),
  constraint billing_payments_reference_key unique (provider, reference)
);

-- A purpose is paid once.
create unique index if not exists billing_payments_purpose_paid_key
  on public.billing_payments(account_id, purpose) where status = 'success';
-- The server never charges the saved card twice at once for one purpose.
create unique index if not exists billing_payments_purpose_charging_key
  on public.billing_payments(account_id, purpose)
  where status = 'pending' and channel = 'saved_card';
create index if not exists idx_billing_payments_pending
  on public.billing_payments(created_at) where status = 'pending';
create index if not exists idx_billing_payments_refund
  on public.billing_payments(refund_status) where refund_status in ('needed', 'failed');

-- Webhook deliveries, stored before they are handled, so a redelivery is
-- recognised and a failed handling is retried.
create table if not exists public.billing_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_key text not null,
  event_type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  outcome text,
  attempts integer not null default 0,
  last_error text,
  constraint billing_events_key unique (provider, event_key)
);

create index if not exists idx_billing_events_unprocessed
  on public.billing_events(received_at) where processed_at is null;

-- Billing emails, written in the same transaction as the change they report,
-- and sent (and retried) by the server.
create table if not exists public.billing_emails (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.billing_accounts(id) on delete cascade,
  kind text not null,
  dedupe_key text not null unique,
  data jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  constraint billing_emails_kind_check
    check (kind in ('payment_succeeded', 'payment_failed', 'subscription_ending', 'subscription_ended')),
  constraint billing_emails_status_check check (status in ('pending', 'sent'))
);

create index if not exists idx_billing_emails_pending
  on public.billing_emails(created_at) where status = 'pending';

-- ── 3. Access ──────────────────────────────────────────────────────────────

alter table public.billing_subscriptions enable row level security;
alter table public.billing_packs enable row level security;
alter table public.billing_pack_prices enable row level security;
alter table public.billing_payments enable row level security;
alter table public.billing_events enable row level security;
alter table public.billing_emails enable row level security;

revoke all on table
  public.billing_subscriptions, public.billing_packs, public.billing_pack_prices,
  public.billing_payments, public.billing_events, public.billing_emails
  from public, anon, authenticated;
grant all on table
  public.billing_subscriptions, public.billing_packs, public.billing_pack_prices,
  public.billing_payments, public.billing_events, public.billing_emails
  to service_role;

-- The pack catalogue is public, like the plans.
grant select on table public.billing_packs, public.billing_pack_prices to anon, authenticated;

drop policy if exists billing_packs_read_active on public.billing_packs;
create policy billing_packs_read_active on public.billing_packs
  for select to anon, authenticated
  using (is_active);

drop policy if exists billing_pack_prices_read_active on public.billing_pack_prices;
create policy billing_pack_prices_read_active on public.billing_pack_prices
  for select to anon, authenticated
  using (is_active);

-- The account's team sees its card's brand and last digits, like its status.
grant select (card_brand, card_last4, card_exp) on table public.billing_accounts to authenticated;

-- billing_subscriptions, billing_payments, billing_events and billing_emails
-- have no policies: the console reads billing through the server.

-- ── 4. Settings helpers ────────────────────────────────────────────────────

-- A whole-number list setting (billing_retry_days); malformed is an error.
create or replace function public.platform_setting_int_array(p_key text)
returns integer[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
  e jsonb;
  result integer[] := '{}';
begin
  select ps.value into v from public.platform_settings ps where ps.key = p_key;
  if v is null then
    raise exception 'platform_settings.% is not set', p_key using errcode = 'P0002';
  end if;
  if jsonb_typeof(v) <> 'array' then
    raise exception 'platform_settings.% must be a list of whole numbers', p_key using errcode = '22023';
  end if;
  for e in select value from jsonb_array_elements(v) loop
    if jsonb_typeof(e) <> 'number' or (e #>> '{}')::numeric <> trunc((e #>> '{}')::numeric)
       or (e #>> '{}')::numeric < 0 then
      raise exception 'platform_settings.% must be a list of whole numbers', p_key using errcode = '22023';
    end if;
    result := result || (e #>> '{}')::integer;
  end loop;
  return result;
end;
$$;

-- Whether customers in this country may check out now (others join the
-- waitlist until the second provider exists).
create or replace function public.billing_checkout_allowed(p_country text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select ps.value ? upper(btrim(coalesce(p_country, '')))
       from public.platform_settings ps
      where ps.key = 'billing_checkout_countries'
        and jsonb_typeof(ps.value) = 'array'),
    false);
$$;

-- ── 5. Billing periods ─────────────────────────────────────────────────────

-- The monthly period that contains p_at, counted from the anchor. Each
-- boundary is anchor + n months in UTC, so a cycle anchored on the 31st
-- renews on the last day of shorter months and on the 31st again after.
create or replace function public.billing_period_at(p_anchor timestamptz, p_at timestamptz)
returns table (period_start timestamptz, period_end timestamptz)
language plpgsql
immutable
set search_path = ''
as $$
declare
  a timestamp := p_anchor at time zone 'UTC';
  t timestamp := p_at at time zone 'UTC';
  n integer;
begin
  if p_at < p_anchor then
    n := 0;
  else
    n := (extract(year from t)::integer - extract(year from a)::integer) * 12
       + (extract(month from t)::integer - extract(month from a)::integer);
    if a + make_interval(months => n) > t then
      n := n - 1;
    end if;
  end if;
  return query select
    (a + make_interval(months => n)) at time zone 'UTC',
    (a + make_interval(months => n + 1)) at time zone 'UTC';
end;
$$;

-- The account's usage period: its billing period while it has a paid plan,
-- else the calendar month in UTC (previews, managed accounts).
create or replace function public.usage_period_bounds(p_account uuid)
returns table (period_start timestamptz, period_end timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_anchor timestamptz;
begin
  select s.period_anchor into v_anchor
    from public.billing_subscriptions s
    join public.billing_accounts ba on ba.id = s.account_id
   where s.account_id = p_account
     and s.ended_at is null
     and ba.status in ('active', 'past_due', 'ending', 'suspended');

  if v_anchor is not null then
    return query select b.period_start, b.period_end from public.billing_period_at(v_anchor, now()) b;
    return;
  end if;

  return query select
    date_trunc('month', now() at time zone 'UTC') at time zone 'UTC',
    (date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC';
end;
$$;

-- ── 6. Internal helpers ────────────────────────────────────────────────────

create or replace function public.billing_queue_email(
  p_account uuid,
  p_kind text,
  p_dedupe_key text,
  p_data jsonb
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.billing_emails (account_id, kind, dedupe_key, data)
  values (p_account, p_kind, p_dedupe_key, coalesce(p_data, '{}'::jsonb))
  on conflict (dedupe_key) do nothing;
$$;

create or replace function public.billing_plan_amount(p_plan text, p_currency text)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v bigint;
begin
  select pp.amount_minor into v
    from public.plan_prices pp
    join public.plans pl on pl.key = pp.plan_key
   where pp.plan_key = p_plan
     and pp.currency = p_currency
     and pp.billing_interval = 'month'
     and pp.is_active
     and pl.is_active;
  if v is null then
    raise exception 'The % plan has no % price', p_plan, p_currency using errcode = 'P0002';
  end if;
  return v;
end;
$$;

-- The prorated price of moving to a dearer plan for the rest of the period,
-- rounded up to the whole cent. Zero when the new plan is not dearer.
create or replace function public.billing_upgrade_amount(
  p_old_minor bigint,
  p_new_minor bigint,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_now timestamptz
)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case
    when p_new_minor <= p_old_minor or p_now >= p_period_end or p_period_end <= p_period_start then 0
    else ceil(
      (p_new_minor - p_old_minor)::numeric
      * extract(epoch from (p_period_end - greatest(p_now, p_period_start)))
      / extract(epoch from (p_period_end - p_period_start))
    )::bigint
  end;
$$;

-- Marks a failed renewal on the account: past due with a grace period and
-- retries, or the next retry, or no more retries.
create or replace function public.billing_note_renewal_failed(p_account uuid, p_now timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s public.billing_subscriptions%rowtype;
  v_status text;
  v_retry_days integer[] := public.platform_setting_int_array('billing_retry_days');
  v_grace integer := public.platform_setting_int('billing_grace_days');
  v_next timestamptz;
  v_count integer;
  v_plan_name text;
begin
  select ba.status into v_status from public.billing_accounts ba where ba.id = p_account for update;
  select * into s from public.billing_subscriptions bs where bs.account_id = p_account for update;
  if s.account_id is null or v_status not in ('active', 'past_due') then
    return;
  end if;
  select pl.name into v_plan_name from public.plans pl where pl.key = s.plan_key;

  if v_status = 'active' then
    s.past_due_since := p_now;
    s.grace_until := p_now + make_interval(days => v_grace);
    v_count := 0;
  else
    v_count := s.retry_count + 1;
  end if;

  -- The next retry is the next retry day (counted from the first failure)
  -- that still falls inside the grace period.
  v_next := null;
  if v_count < coalesce(array_length(v_retry_days, 1), 0) then
    v_next := s.past_due_since + make_interval(days => v_retry_days[v_count + 1]);
    if v_next >= s.grace_until then
      v_next := null;
    end if;
  end if;

  update public.billing_subscriptions
     set past_due_since = s.past_due_since,
         grace_until = s.grace_until,
         retry_count = v_count,
         next_retry_at = v_next,
         updated_at = p_now
   where account_id = p_account;
  update public.billing_accounts set status = 'past_due', updated_at = p_now where id = p_account;

  if v_next is null and v_count > 0 then
    perform public.billing_queue_email(p_account, 'subscription_ending',
      'subscription_ending:overdue:' || p_account || ':' || extract(epoch from s.past_due_since)::bigint,
      jsonb_build_object('reason', 'payment_overdue', 'planName', v_plan_name, 'endsAt', s.grace_until));
  else
    perform public.billing_queue_email(p_account, 'payment_failed',
      'payment_failed:' || p_account || ':' || extract(epoch from s.past_due_since)::bigint || ':' || v_count,
      jsonb_build_object('planName', v_plan_name, 'amountMinor', s.amount_minor, 'currency', s.currency,
                         'nextRetryAt', v_next, 'liveUntil', s.grace_until));
  end if;
end;
$$;

-- ── 7. Starting a payment ──────────────────────────────────────────────────

-- Records what a payment is for and returns what to charge. The amount comes
-- from the catalogue and the account's own subscription, never the caller.
--   p_kind 'subscribe'  (checkout): the first payment of a plan.
--   p_kind 'renewal'    (saved_card: the server's renewal or retry;
--                        checkout: the customer paying an overdue period).
--   p_kind 'upgrade'    (saved_card): the prorated difference to p_plan.
--   p_kind 'pack'       (saved_card or checkout): pack p_pack.
--   p_kind 'card_check' (checkout): a small charge that saves a new card.
-- Returns status 'pending' with the reference to charge, or 'failed' when a
-- renewal cannot be charged because no card is saved (already recorded).
create or replace function public.billing_begin_payment(
  p_account uuid,
  p_kind text,
  p_channel text,
  p_plan text default null,
  p_pack text default null,
  p_now timestamptz default now()
)
returns table (
  status text,
  reference text,
  amount_minor bigint,
  currency text,
  email text,
  authorization_code text,
  customer_code text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ba public.billing_accounts%rowtype;
  s public.billing_subscriptions%rowtype;
  v_amount bigint;
  v_plan text;
  v_pack text;
  v_purpose text;
  v_period timestamptz;
  v_reference text;
  v_email text;
  v_status text := 'pending';
begin
  if p_channel not in ('checkout', 'saved_card') then
    raise exception 'Unknown payment channel %', p_channel using errcode = '22023';
  end if;

  select * into ba from public.billing_accounts a where a.id = p_account for update;
  if ba.id is null then
    raise exception 'billing account % does not exist', p_account using errcode = 'P0002';
  end if;
  if ba.kind <> 'direct' or ba.status = 'managed' then
    raise exception 'This account is billed by its provider' using errcode = '55000';
  end if;
  if ba.purged_at is not null then
    raise exception 'This account was closed' using errcode = '55000';
  end if;
  if ba.currency is null or ba.currency not in ('ZAR', 'USD') then
    raise exception 'This account has no billing currency' using errcode = '55000';
  end if;
  select * into s from public.billing_subscriptions bs where bs.account_id = p_account for update;

  if p_kind = 'subscribe' then
    if p_channel <> 'checkout' then
      raise exception 'A first payment is made at checkout' using errcode = '22023';
    end if;
    if ba.status not in ('unpaid', 'ended') then
      raise exception 'This account already has a plan' using errcode = '55000';
    end if;
    if p_plan is null then
      raise exception 'Choose a plan' using errcode = '22023';
    end if;
    v_plan := p_plan;
    v_amount := public.billing_plan_amount(v_plan, ba.currency);
    v_purpose := 'subscribe:' || (coalesce(s.generation, 0) + 1);

  elsif p_kind = 'renewal' then
    if s.account_id is null or s.ended_at is not null then
      raise exception 'This account has no plan to renew' using errcode = '55000';
    end if;
    if p_channel = 'saved_card' then
      if not (
        (ba.status = 'active' and not s.cancel_at_period_end and s.current_period_end <= p_now)
        or (ba.status = 'past_due' and s.next_retry_at is not null and s.next_retry_at <= p_now)
      ) then
        raise exception 'No payment is due for this account' using errcode = '55000';
      end if;
    elsif ba.status not in ('past_due', 'suspended') then
      raise exception 'No payment is overdue for this account' using errcode = '55000';
    end if;
    v_plan := coalesce(s.scheduled_plan_key, s.plan_key);
    v_amount := public.billing_plan_amount(v_plan, s.currency);
    v_period := s.current_period_end;
    v_purpose := 'period:' || s.generation || ':' || extract(epoch from s.current_period_end)::bigint;

  elsif p_kind = 'upgrade' then
    if p_channel <> 'saved_card' then
      raise exception 'An upgrade is charged to the saved card' using errcode = '22023';
    end if;
    if ba.status <> 'active' or s.account_id is null or s.ended_at is not null then
      raise exception 'Only an active plan can be upgraded' using errcode = '55000';
    end if;
    v_plan := p_plan;
    v_amount := public.billing_upgrade_amount(
      s.amount_minor, public.billing_plan_amount(v_plan, s.currency),
      s.current_period_start, s.current_period_end, p_now);
    if v_amount < public.platform_setting_int('billing_min_charge_minor') then
      raise exception 'This upgrade has nothing to charge' using errcode = '55000';
    end if;
    v_purpose := 'upgrade:' || s.generation || ':' || extract(epoch from s.current_period_start)::bigint
              || ':' || v_plan;

  elsif p_kind = 'pack' then
    if ba.status not in ('active', 'ending') then
      raise exception 'Packs can be bought while a plan is active' using errcode = '55000';
    end if;
    select bp.key, pr.amount_minor into v_pack, v_amount
      from public.billing_packs bp
      join public.billing_pack_prices pr on pr.pack_key = bp.key
     where bp.key = p_pack and bp.is_active and pr.is_active and pr.currency = ba.currency;
    if v_pack is null then
      raise exception 'That pack is not available' using errcode = 'P0002';
    end if;
    -- One purchase of a pack per minute, so a double click charges once.
    v_purpose := 'pack:' || v_pack || ':' || to_char(p_now at time zone 'UTC', 'YYYYMMDDHH24MI');

  elsif p_kind = 'card_check' then
    if p_channel <> 'checkout' then
      raise exception 'A new card is saved at checkout' using errcode = '22023';
    end if;
    if ba.status not in ('active', 'ending', 'past_due') then
      raise exception 'A card can be changed while a plan is active' using errcode = '55000';
    end if;
    v_amount := public.platform_setting_int('billing_card_check_minor');
    v_purpose := 'card:' || gen_random_uuid();

  else
    raise exception 'Unknown payment kind %', p_kind using errcode = '22023';
  end if;

  if exists (select 1 from public.billing_payments bp
              where bp.account_id = p_account and bp.purpose = v_purpose and bp.status = 'success') then
    raise exception 'This has already been paid' using errcode = '23505';
  end if;
  if p_channel = 'saved_card' and exists (
    select 1 from public.billing_payments bp
     where bp.account_id = p_account and bp.purpose = v_purpose and bp.status = 'pending'
       and bp.channel = 'saved_card') then
    raise exception 'A payment for this is already being processed' using errcode = '23505';
  end if;

  v_email := coalesce(nullif(btrim(ba.billing_email), ''),
                      (select u.email from auth.users u where u.id = ba.owner_user_id));
  if v_email is null then
    raise exception 'This account has no billing email' using errcode = '55000';
  end if;

  v_reference := 'lc_' || replace(p_kind, '_', '') || '_' || replace(gen_random_uuid()::text, '-', '');

  insert into public.billing_payments
    (account_id, provider, reference, kind, channel, purpose, amount_minor, currency,
     plan_key, pack_key, period_start, created_at)
  values
    (p_account, 'paystack', v_reference, p_kind, p_channel, v_purpose, v_amount,
     case when p_kind = 'renewal' then s.currency else ba.currency end,
     v_plan, v_pack, v_period, p_now);

  -- A renewal with no saved card fails at once, like a declined card.
  if p_channel = 'saved_card' and ba.provider_auth_code is null then
    update public.billing_payments bp
       set status = 'failed', failure_reason = 'No saved card', completed_at = p_now
     where bp.provider = 'paystack' and bp.reference = v_reference;
    if p_kind = 'renewal' then
      perform public.billing_note_renewal_failed(p_account, p_now);
    end if;
    v_status := 'failed';
  end if;

  return query select v_status, v_reference, v_amount,
    case when p_kind = 'renewal' then s.currency else ba.currency end,
    v_email, ba.provider_auth_code, ba.provider_customer_id;
end;
$$;

-- ── 8. Applying a verified payment ─────────────────────────────────────────

-- Applies a payment the server verified with Paystack. p_payment:
--   reference, amount_minor, currency, paid_at, transaction_id,
--   customer_code, authorization: {code, reusable, brand, last4, exp_month, exp_year}
-- Returns result:
--   applied          the payment was applied now
--   already_applied  it had been applied before (a repeated webhook)
--   refund           money was taken that must go back (a double payment, an
--                    amount that does not match the intent, a payment for
--                    something no longer possible, or a card check)
--   unknown          the reference is not one of this platform's payments
create or replace function public.billing_apply_payment(p_payment jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pay public.billing_payments%rowtype;
  ba public.billing_accounts%rowtype;
  s public.billing_subscriptions%rowtype;
  v_paid_at timestamptz := coalesce((p_payment->>'paid_at')::timestamptz, now());
  v_auth jsonb := p_payment->'authorization';
  v_save_card boolean;
  v_reason text;
  v_period record;
  v_pack public.billing_packs%rowtype;
  v_plan_name text;
  v_result text := 'applied';
begin
  select * into pay from public.billing_payments bp
   where bp.provider = 'paystack' and bp.reference = p_payment->>'reference'
   for update;
  if pay.id is null then
    return jsonb_build_object('result', 'unknown');
  end if;
  if pay.status = 'success' or pay.status = 'duplicate' then
    return jsonb_build_object('result', 'already_applied', 'account_id', pay.account_id, 'kind', pay.kind,
                              'reference', pay.reference);
  end if;

  select * into ba from public.billing_accounts a where a.id = pay.account_id for update;
  select * into s from public.billing_subscriptions bs where bs.account_id = pay.account_id for update;

  -- Never trust an amount from outside: it must match the intent exactly.
  if (p_payment->>'amount_minor')::bigint is distinct from pay.amount_minor
     or upper(p_payment->>'currency') is distinct from pay.currency then
    v_reason := 'Paid amount does not match the payment';
  elsif exists (select 1 from public.billing_payments bp
                 where bp.account_id = pay.account_id and bp.purpose = pay.purpose
                   and bp.status = 'success') then
    v_reason := 'Already paid';
  elsif pay.kind = 'subscribe' and ba.status not in ('unpaid', 'ended') then
    v_reason := 'The account already had a plan';
  elsif pay.kind = 'renewal' and (s.account_id is null or s.ended_at is not null
        or ba.status not in ('active', 'past_due', 'suspended')
        or pay.period_start is distinct from s.current_period_end) then
    v_reason := 'The period was no longer due';
  elsif pay.kind = 'upgrade' and (ba.status <> 'active' or s.account_id is null
        or split_part(pay.purpose, ':', 3)::bigint <> extract(epoch from s.current_period_start)::bigint) then
    v_reason := 'The plan changed before the upgrade was paid';
  end if;

  if v_reason is not null then
    update public.billing_payments bp
       set status = 'duplicate', failure_reason = v_reason, refund_status = 'needed',
           provider_transaction_id = p_payment->>'transaction_id', completed_at = v_paid_at
     where bp.id = pay.id;
    return jsonb_build_object('result', 'refund', 'account_id', pay.account_id, 'kind', pay.kind,
                              'reference', pay.reference, 'reason', v_reason);
  end if;

  update public.billing_payments bp
     set status = 'success', provider_transaction_id = p_payment->>'transaction_id',
         completed_at = v_paid_at, failure_reason = null
   where bp.id = pay.id;

  -- Keep the new card for later charges, when it can be charged again.
  v_save_card := pay.kind in ('subscribe', 'renewal', 'card_check')
                 and coalesce((v_auth->>'reusable')::boolean, false)
                 and nullif(v_auth->>'code', '') is not null;
  update public.billing_accounts a
     set provider = 'paystack',
         provider_customer_id = coalesce(nullif(p_payment->>'customer_code', ''), a.provider_customer_id),
         provider_auth_code = case when v_save_card then v_auth->>'code' else a.provider_auth_code end,
         card_brand = case when v_save_card then nullif(v_auth->>'brand', '') else a.card_brand end,
         card_last4 = case when v_save_card then nullif(v_auth->>'last4', '') else a.card_last4 end,
         card_exp = case when v_save_card and v_auth->>'exp_month' is not null
                         then lpad(v_auth->>'exp_month', 2, '0') || '/' || right(v_auth->>'exp_year', 2)
                         else a.card_exp end,
         updated_at = v_paid_at
   where a.id = pay.account_id;

  if pay.kind = 'subscribe' then
    select * into v_period from public.billing_period_at(v_paid_at, v_paid_at);
    insert into public.billing_subscriptions as bs
      (account_id, generation, plan_key, currency, amount_minor, period_anchor,
       current_period_start, current_period_end, created_at, updated_at)
    values
      (pay.account_id, 1, pay.plan_key, pay.currency, pay.amount_minor, v_paid_at,
       v_period.period_start, v_period.period_end, v_paid_at, v_paid_at)
    on conflict (account_id) do update
       set generation = bs.generation + 1,
           plan_key = excluded.plan_key,
           currency = excluded.currency,
           amount_minor = excluded.amount_minor,
           period_anchor = excluded.period_anchor,
           current_period_start = excluded.current_period_start,
           current_period_end = excluded.current_period_end,
           cancel_at_period_end = false,
           scheduled_plan_key = null,
           past_due_since = null, grace_until = null, retry_count = 0, next_retry_at = null,
           suspended_at = null, ended_at = null,
           updated_at = excluded.updated_at;
    update public.billing_accounts a
       set status = 'active', plan_key = pay.plan_key, updated_at = v_paid_at
     where a.id = pay.account_id;

  elsif pay.kind = 'renewal' then
    if ba.status = 'suspended' then
      -- The widget was paused, so a new billing cycle starts on payment.
      select * into v_period from public.billing_period_at(v_paid_at, v_paid_at);
      update public.billing_subscriptions
         set period_anchor = v_paid_at,
             current_period_start = v_period.period_start,
             current_period_end = v_period.period_end
       where account_id = pay.account_id;
    else
      -- The paid period follows on from the last one.
      select * into v_period from public.billing_period_at(s.period_anchor, s.current_period_end);
      update public.billing_subscriptions
         set current_period_start = v_period.period_start,
             current_period_end = v_period.period_end
       where account_id = pay.account_id;
    end if;
    update public.billing_subscriptions
       set plan_key = pay.plan_key,
           amount_minor = pay.amount_minor,
           scheduled_plan_key = null,
           past_due_since = null, grace_until = null, retry_count = 0, next_retry_at = null,
           suspended_at = null,
           updated_at = v_paid_at
     where account_id = pay.account_id;
    update public.billing_accounts a
       set status = 'active', plan_key = pay.plan_key, updated_at = v_paid_at
     where a.id = pay.account_id;

  elsif pay.kind = 'upgrade' then
    update public.billing_subscriptions
       set plan_key = pay.plan_key,
           amount_minor = public.billing_plan_amount(pay.plan_key, s.currency),
           scheduled_plan_key = null,
           updated_at = v_paid_at
     where account_id = pay.account_id;
    update public.billing_accounts a
       set plan_key = pay.plan_key, updated_at = v_paid_at
     where a.id = pay.account_id;

  elsif pay.kind = 'pack' then
    select * into v_pack from public.billing_packs bp where bp.key = pay.pack_key;
    insert into public.usage_credits
      (account_id, metric, quantity_total, quantity_remaining, source, provider_ref, expires_at, created_at)
    values
      (pay.account_id, v_pack.metric, v_pack.quantity, v_pack.quantity, 'pack',
       'paystack:' || pay.reference, v_paid_at + make_interval(days => v_pack.validity_days), v_paid_at)
    on conflict (provider_ref) do nothing;

  elsif pay.kind = 'card_check' then
    -- The card is saved; the small charge goes back.
    update public.billing_payments bp set refund_status = 'needed' where bp.id = pay.id;
    v_result := 'refund';
  end if;

  -- Plan payments get the platform's email; Paystack sends its own receipt
  -- for every payment, packs included.
  if pay.kind in ('subscribe', 'renewal', 'upgrade') then
    select pl.name into v_plan_name from public.plans pl where pl.key = pay.plan_key;
    perform public.billing_queue_email(pay.account_id, 'payment_succeeded',
      'payment_succeeded:' || pay.reference,
      jsonb_build_object(
        'planName', v_plan_name,
        'amountMinor', pay.amount_minor, 'currency', pay.currency,
        'paidUntil', (select bs.current_period_end from public.billing_subscriptions bs
                       where bs.account_id = pay.account_id)));
  end if;

  return jsonb_build_object('result', v_result, 'account_id', pay.account_id, 'kind', pay.kind,
                            'reference', pay.reference);
end;
$$;

-- Records that a payment did not go through. A failed renewal charge of the
-- saved card moves the account into (or along) its grace period. A checkout
-- the customer left or a declined card at checkout changes nothing else.
create or replace function public.billing_fail_payment(
  p_reference text,
  p_reason text,
  p_abandoned boolean default false,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pay public.billing_payments%rowtype;
begin
  select * into pay from public.billing_payments bp
   where bp.provider = 'paystack' and bp.reference = p_reference
   for update;
  if pay.id is null then
    return jsonb_build_object('result', 'unknown');
  end if;
  if pay.status <> 'pending' then
    return jsonb_build_object('result', 'already_settled', 'status', pay.status);
  end if;

  update public.billing_payments bp
     -- Only a customer leaves a checkout; a saved-card charge that never
     -- finished counts as declined.
     set status = case when p_abandoned and pay.channel = 'checkout' then 'abandoned' else 'failed' end,
         failure_reason = left(coalesce(p_reason, 'Declined'), 500),
         completed_at = p_now
   where bp.id = pay.id;

  if pay.kind = 'renewal' and pay.channel = 'saved_card' then
    perform public.billing_note_renewal_failed(pay.account_id, p_now);
  end if;

  return jsonb_build_object('result', 'recorded', 'account_id', pay.account_id, 'kind', pay.kind);
end;
$$;

-- ── 9. Plan changes and cancelling ─────────────────────────────────────────

-- Moves an active account to another plan.
--   A dearer plan: returns action 'charge' with the prorated amount (the
--   caller charges it with billing_begin_payment 'upgrade'), or switches at
--   once ('switched') when the difference is below the smallest charge.
--   A cheaper plan: scheduled for the next renewal ('scheduled'); refused
--   while the account has more widgets than that plan allows.
--   The current plan: clears a scheduled change ('unchanged').
create or replace function public.billing_change_plan(
  p_account uuid,
  p_plan text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ba public.billing_accounts%rowtype;
  s public.billing_subscriptions%rowtype;
  v_new bigint;
  v_old_order integer;
  v_new_order integer;
  v_amount bigint;
  v_max integer;
  v_widgets integer;
begin
  select * into ba from public.billing_accounts a where a.id = p_account for update;
  select * into s from public.billing_subscriptions bs where bs.account_id = p_account for update;
  if ba.id is null or s.account_id is null or s.ended_at is not null or ba.status not in ('active', 'ending') then
    raise exception 'Only an active plan can be changed' using errcode = '55000';
  end if;
  if ba.status = 'ending' then
    raise exception 'Undo the cancellation before changing plan' using errcode = '55000';
  end if;
  v_new := public.billing_plan_amount(p_plan, s.currency);

  if p_plan = s.plan_key then
    update public.billing_subscriptions set scheduled_plan_key = null, updated_at = p_now
     where account_id = p_account;
    return jsonb_build_object('action', 'unchanged');
  end if;

  select pl.sort_order into v_old_order from public.plans pl where pl.key = s.plan_key;
  select pl.sort_order, pl.max_widgets into v_new_order, v_max from public.plans pl where pl.key = p_plan;

  if v_new > s.amount_minor or (v_new = s.amount_minor and v_new_order > v_old_order) then
    v_amount := public.billing_upgrade_amount(s.amount_minor, v_new, s.current_period_start,
                                              s.current_period_end, p_now);
    if v_amount < public.platform_setting_int('billing_min_charge_minor') then
      update public.billing_subscriptions
         set plan_key = p_plan, amount_minor = v_new, scheduled_plan_key = null, updated_at = p_now
       where account_id = p_account;
      update public.billing_accounts set plan_key = p_plan, updated_at = p_now where id = p_account;
      return jsonb_build_object('action', 'switched');
    end if;
    return jsonb_build_object('action', 'charge', 'amount_minor', v_amount, 'currency', s.currency);
  end if;

  select count(*) into v_widgets from public.tenants t where t.billing_account_id = p_account;
  if v_widgets > v_max then
    raise exception 'The % plan allows % widget(s); remove the extra widgets first', p_plan, v_max
      using errcode = '55000';
  end if;
  update public.billing_subscriptions set scheduled_plan_key = p_plan, updated_at = p_now
   where account_id = p_account;
  return jsonb_build_object('action', 'scheduled', 'effective_at', s.current_period_end);
end;
$$;

-- Cancels at the end of the period (p_cancel true) or undoes that.
create or replace function public.billing_set_cancel(
  p_account uuid,
  p_cancel boolean,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ba public.billing_accounts%rowtype;
  s public.billing_subscriptions%rowtype;
  v_plan_name text;
begin
  select * into ba from public.billing_accounts a where a.id = p_account for update;
  select * into s from public.billing_subscriptions bs where bs.account_id = p_account for update;
  if s.account_id is null or s.ended_at is not null then
    raise exception 'This account has no plan' using errcode = '55000';
  end if;

  if p_cancel then
    if ba.status = 'ending' then
      return jsonb_build_object('status', 'ending', 'ends_at', s.current_period_end);
    end if;
    if ba.status <> 'active' then
      raise exception 'Only an active plan can be cancelled' using errcode = '55000';
    end if;
    update public.billing_subscriptions
       set cancel_at_period_end = true, scheduled_plan_key = null, updated_at = p_now
     where account_id = p_account;
    update public.billing_accounts set status = 'ending', updated_at = p_now where id = p_account;
    select pl.name into v_plan_name from public.plans pl where pl.key = s.plan_key;
    perform public.billing_queue_email(p_account, 'subscription_ending',
      'subscription_ending:cancelled:' || p_account || ':' || s.generation || ':'
        || extract(epoch from s.current_period_end)::bigint,
      jsonb_build_object('reason', 'cancelled', 'planName', v_plan_name, 'endsAt', s.current_period_end));
    return jsonb_build_object('status', 'ending', 'ends_at', s.current_period_end);
  end if;

  if ba.status = 'active' then
    return jsonb_build_object('status', 'active');
  end if;
  if ba.status <> 'ending' or s.current_period_end <= p_now then
    raise exception 'This plan can no longer be kept; subscribe again' using errcode = '55000';
  end if;
  update public.billing_subscriptions set cancel_at_period_end = false, updated_at = p_now
   where account_id = p_account;
  update public.billing_accounts set status = 'active', updated_at = p_now where id = p_account;
  return jsonb_build_object('status', 'active');
end;
$$;

-- ── 10. Daily lifecycle ────────────────────────────────────────────────────

-- Moves accounts along without charging anything: past due beyond grace to
-- suspended, suspended long enough to ended, cancelled at period end to ended.
create or replace function public.billing_lifecycle_tick(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_suspend integer := public.platform_setting_int('billing_suspend_days');
  v_retention integer := public.platform_setting_int('billing_retention_days');
  r record;
  v_suspended integer := 0;
  v_ended integer := 0;
begin
  for r in
    select s.account_id, s.grace_until
      from public.billing_subscriptions s
      join public.billing_accounts ba on ba.id = s.account_id
     where ba.status = 'past_due' and s.grace_until <= p_now
     for update of s, ba
  loop
    update public.billing_subscriptions
       set suspended_at = r.grace_until, next_retry_at = null, updated_at = p_now
     where account_id = r.account_id;
    update public.billing_accounts set status = 'suspended', updated_at = p_now where id = r.account_id;
    v_suspended := v_suspended + 1;
  end loop;

  for r in
    select s.account_id, s.plan_key, s.generation
      from public.billing_subscriptions s
      join public.billing_accounts ba on ba.id = s.account_id
     where (ba.status = 'suspended' and s.suspended_at + make_interval(days => v_suspend) <= p_now)
        or (ba.status = 'ending' and s.current_period_end <= p_now)
     for update of s, ba
  loop
    update public.billing_subscriptions
       set ended_at = p_now, cancel_at_period_end = false, scheduled_plan_key = null,
           next_retry_at = null, updated_at = p_now
     where account_id = r.account_id;
    update public.billing_accounts set status = 'ended', updated_at = p_now where id = r.account_id;
    perform public.billing_queue_email(r.account_id, 'subscription_ended',
      'subscription_ended:' || r.account_id || ':' || r.generation,
      jsonb_build_object('planName', (select pl.name from public.plans pl where pl.key = r.plan_key),
                         'dataRetainedUntil', p_now + make_interval(days => v_retention)));
    v_ended := v_ended + 1;
  end loop;

  return jsonb_build_object('suspended', v_suspended, 'ended', v_ended);
end;
$$;

-- Accounts whose saved card is due to be charged: renewals and retries.
create or replace function public.billing_due_renewals(p_now timestamptz default now())
returns table (account_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select s.account_id
    from public.billing_subscriptions s
    join public.billing_accounts ba on ba.id = s.account_id
   where s.ended_at is null
     and ba.kind = 'direct'
     and ((ba.status = 'active' and not s.cancel_at_period_end and s.current_period_end <= p_now)
          or (ba.status = 'past_due' and s.next_retry_at is not null and s.next_retry_at <= p_now))
     and not exists (
       select 1 from public.billing_payments bp
        where bp.account_id = s.account_id and bp.status = 'pending' and bp.channel = 'saved_card'
          and bp.kind = 'renewal')
   order by s.current_period_end;
$$;

-- ── 11. Deleting ended accounts' data ──────────────────────────────────────

-- Deletes the widgets and usage of direct accounts that ended more than
-- billing_retention_days ago. The account, its members and its payments stay
-- (payments are financial records). With p_dry_run nothing is deleted; the
-- rows show what would be. Reseller-managed accounts are never touched.
create or replace function public.billing_purge_ended(
  p_dry_run boolean default true,
  p_now timestamptz default now()
)
returns table (account_id uuid, ended_at timestamptz, widgets integer, purged boolean, error text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_retention integer := public.platform_setting_int('billing_retention_days');
  r record;
  v_widgets integer;
begin
  for r in
    select ba.id, s.ended_at as ended
      from public.billing_accounts ba
      join public.billing_subscriptions s on s.account_id = ba.id
     where ba.kind = 'direct'
       and ba.status = 'ended'
       and ba.purged_at is null
       and s.ended_at is not null
       and s.ended_at + make_interval(days => v_retention) <= p_now
     order by s.ended_at
  loop
    select count(*) into v_widgets from public.tenants t where t.billing_account_id = r.id;
    if p_dry_run then
      return query select r.id, r.ended, v_widgets, false, null::text;
      continue;
    end if;
    begin
      delete from public.action_logs al
       where al.tenant_id in (select t.id from public.tenants t where t.billing_account_id = r.id);
      delete from public.tenants t where t.billing_account_id = r.id;
      delete from public.usage_counters uc where uc.account_id = r.id;
      delete from public.usage_credits uc where uc.account_id = r.id;
      delete from public.metered_conversations mc where mc.account_id = r.id;
      update public.billing_accounts a set purged_at = p_now, updated_at = p_now where a.id = r.id;
      return query select r.id, r.ended, v_widgets, true, null::text;
    exception when others then
      return query select r.id, r.ended, v_widgets, false, sqlerrm;
    end;
  end loop;
end;
$$;

-- ── 12. Server only ────────────────────────────────────────────────────────

revoke execute on function public.platform_setting_int_array(text) from public, anon, authenticated;
revoke execute on function public.billing_checkout_allowed(text) from public, anon, authenticated;
revoke execute on function public.billing_period_at(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.usage_period_bounds(uuid) from public, anon, authenticated;
revoke execute on function public.billing_queue_email(uuid, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.billing_plan_amount(text, text) from public, anon, authenticated;
revoke execute on function public.billing_upgrade_amount(bigint, bigint, timestamptz, timestamptz, timestamptz)
  from public, anon, authenticated;
revoke execute on function public.billing_note_renewal_failed(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.billing_begin_payment(uuid, text, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke execute on function public.billing_apply_payment(jsonb) from public, anon, authenticated;
revoke execute on function public.billing_fail_payment(text, text, boolean, timestamptz) from public, anon, authenticated;
revoke execute on function public.billing_change_plan(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.billing_set_cancel(uuid, boolean, timestamptz) from public, anon, authenticated;
revoke execute on function public.billing_lifecycle_tick(timestamptz) from public, anon, authenticated;
revoke execute on function public.billing_due_renewals(timestamptz) from public, anon, authenticated;
revoke execute on function public.billing_purge_ended(boolean, timestamptz) from public, anon, authenticated;

grant execute on function public.platform_setting_int_array(text) to service_role;
grant execute on function public.billing_checkout_allowed(text) to service_role;
grant execute on function public.billing_period_at(timestamptz, timestamptz) to service_role;
grant execute on function public.usage_period_bounds(uuid) to service_role;
grant execute on function public.billing_queue_email(uuid, text, text, jsonb) to service_role;
grant execute on function public.billing_plan_amount(text, text) to service_role;
grant execute on function public.billing_upgrade_amount(bigint, bigint, timestamptz, timestamptz, timestamptz)
  to service_role;
grant execute on function public.billing_note_renewal_failed(uuid, timestamptz) to service_role;
grant execute on function public.billing_begin_payment(uuid, text, text, text, text, timestamptz) to service_role;
grant execute on function public.billing_apply_payment(jsonb) to service_role;
grant execute on function public.billing_fail_payment(text, text, boolean, timestamptz) to service_role;
grant execute on function public.billing_change_plan(uuid, text, timestamptz) to service_role;
grant execute on function public.billing_set_cancel(uuid, boolean, timestamptz) to service_role;
grant execute on function public.billing_lifecycle_tick(timestamptz) to service_role;
grant execute on function public.billing_due_renewals(timestamptz) to service_role;
grant execute on function public.billing_purge_ended(boolean, timestamptz) to service_role;
