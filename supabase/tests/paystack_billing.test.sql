-- ============================================================================
-- Paystack billing tests (self-serve plan, phase 6)
-- ============================================================================
-- Run against a database with every migration applied:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/paystack_billing.test.sql
-- Data changes run in a transaction that is rolled back.
--
-- Times are passed in (p_now, paid_at), so the whole billing cycle (renewal,
-- failed renewals, retries, grace, suspension, end, data deletion) runs in
-- one go. Privileges are read from the catalog, never by calling a function
-- as a role that lacks them (that kills Supabase's Postgres 17 server).
-- ============================================================================

-- ── 1. Who may run the functions and read the tables ───────────────────────
do $$
declare
  fn text;
  tbl text;
begin
  foreach fn in array array[
    'public.platform_setting_int_array(text)',
    'public.billing_checkout_allowed(text)',
    'public.billing_period_at(timestamptz, timestamptz)',
    'public.usage_period_bounds(uuid)',
    'public.billing_queue_email(uuid, text, text, jsonb)',
    'public.billing_plan_amount(text, text)',
    'public.billing_upgrade_amount(bigint, bigint, timestamptz, timestamptz, timestamptz)',
    'public.billing_note_renewal_failed(uuid, timestamptz)',
    'public.billing_begin_payment(uuid, text, text, text, text, timestamptz)',
    'public.billing_apply_payment(jsonb)',
    'public.billing_fail_payment(text, text, boolean, timestamptz)',
    'public.billing_change_plan(uuid, text, timestamptz)',
    'public.billing_set_cancel(uuid, boolean, timestamptz)',
    'public.billing_lifecycle_tick(timestamptz)',
    'public.billing_due_renewals(timestamptz)',
    'public.billing_purge_ended(boolean, timestamptz)'
  ] loop
    if has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute') then
      raise exception 'FAIL: % must be server only', fn;
    end if;
    if not has_function_privilege('service_role', fn, 'execute') then
      raise exception 'FAIL: the server cannot run %', fn;
    end if;
  end loop;

  foreach tbl in array array['public.billing_subscriptions', 'public.billing_payments',
                             'public.billing_events', 'public.billing_emails'] loop
    if has_table_privilege('anon', tbl, 'select') or has_table_privilege('authenticated', tbl, 'select')
       or has_table_privilege('anon', tbl, 'insert') or has_table_privilege('authenticated', tbl, 'insert')
       or has_table_privilege('authenticated', tbl, 'update') then
      raise exception 'FAIL: % must be server only', tbl;
    end if;
    if not has_table_privilege('service_role', tbl, 'insert') then
      raise exception 'FAIL: the server cannot write %', tbl;
    end if;
    if not (select relrowsecurity from pg_class where oid = tbl::regclass) then
      raise exception 'FAIL: % has row level security off', tbl;
    end if;
  end loop;

  if not has_table_privilege('anon', 'public.billing_packs', 'select')
     or not has_table_privilege('anon', 'public.billing_pack_prices', 'select') then
    raise exception 'FAIL: the pricing page cannot read packs signed out';
  end if;
  if has_table_privilege('authenticated', 'public.billing_packs', 'insert') then
    raise exception 'FAIL: signed-in users can add packs';
  end if;
  if not has_column_privilege('authenticated', 'public.billing_accounts', 'card_last4', 'select') then
    raise exception 'FAIL: the account team cannot see which card is saved';
  end if;
  if has_column_privilege('authenticated', 'public.billing_accounts', 'provider_auth_code', 'select') then
    raise exception 'FAIL: the card authorization must stay server side';
  end if;
end $$;

-- ── 2. Seeded packs and settings ───────────────────────────────────────────
do $$
begin
  if not exists (select 1 from public.billing_packs p join public.billing_pack_prices pr on pr.pack_key = p.key
                  where p.key = 'conversations_1000' and p.metric = 'conversation' and p.quantity = 1000
                    and p.validity_days = 365 and pr.currency = 'ZAR' and pr.amount_minor = 49900) then
    raise exception 'FAIL: the conversations pack differs from the plan';
  end if;
  if not exists (select 1 from public.billing_packs p join public.billing_pack_prices pr on pr.pack_key = p.key
                  where p.key = 'voice_100' and p.metric = 'voice_second' and p.quantity = 6000
                    and pr.currency = 'ZAR' and pr.amount_minor = 14900) then
    raise exception 'FAIL: the voice pack differs from the plan';
  end if;
  if (select count(*) from public.platform_settings where key in (
        'billing_grace_days', 'billing_retry_days', 'billing_suspend_days', 'billing_retention_days',
        'billing_checkout_countries', 'billing_min_charge_minor', 'billing_card_check_minor',
        'billing_pending_timeout_minutes', 'billing_purge_enabled')) <> 9 then
    raise exception 'FAIL: a billing setting is missing';
  end if;
  if (select value from public.platform_settings where key = 'billing_purge_enabled') <> 'false'::jsonb then
    raise exception 'FAIL: data deletion must start switched off (report only)';
  end if;
end $$;

-- ── 3. Periods and prorating ───────────────────────────────────────────────
do $$
declare
  r record;
begin
  select * into r from public.billing_period_at('2027-01-31 10:00Z', '2027-02-15 00:00Z');
  if r.period_start <> '2027-01-31 10:00Z' or r.period_end <> '2027-02-28 10:00Z' then
    raise exception 'FAIL: period from the 31st into February is % to %', r.period_start, r.period_end;
  end if;
  select * into r from public.billing_period_at('2027-01-31 10:00Z', '2027-03-01 00:00Z');
  if r.period_start <> '2027-02-28 10:00Z' or r.period_end <> '2027-03-31 10:00Z' then
    raise exception 'FAIL: a cycle anchored on the 31st does not return to the 31st (% to %)',
      r.period_start, r.period_end;
  end if;
  select * into r from public.billing_period_at('2027-01-15 10:00Z', '2027-02-15 10:00Z');
  if r.period_start <> '2027-02-15 10:00Z' then
    raise exception 'FAIL: a period boundary belongs to the next period';
  end if;
  select * into r from public.billing_period_at('2027-01-15 10:00Z', '2027-01-01 00:00Z');
  if r.period_start <> '2027-01-15 10:00Z' then
    raise exception 'FAIL: a time before the anchor is in the first period';
  end if;

  if public.billing_upgrade_amount(49900, 129900, '2027-01-01Z', '2027-01-31Z', '2027-01-16Z') <> 40000 then
    raise exception 'FAIL: half a period of an R800 difference is not R400';
  end if;
  if public.billing_upgrade_amount(129900, 49900, '2027-01-01Z', '2027-01-31Z', '2027-01-16Z') <> 0 then
    raise exception 'FAIL: a cheaper plan has an upgrade charge';
  end if;
  if public.billing_upgrade_amount(49900, 129900, '2027-01-01Z', '2027-01-31Z', '2027-02-01Z') <> 0 then
    raise exception 'FAIL: an ended period has an upgrade charge';
  end if;
end $$;

begin;

-- ── Fixtures (as the database owner) ──────────────────────────────────────

delete from public.platform_settings where key in (
  'billing_grace_days', 'billing_retry_days', 'billing_suspend_days', 'billing_retention_days',
  'billing_checkout_countries', 'billing_min_charge_minor', 'billing_card_check_minor');
insert into public.platform_settings (key, value) values
  ('billing_grace_days', '7'), ('billing_retry_days', '[1, 3, 6]'), ('billing_suspend_days', '30'),
  ('billing_retention_days', '90'), ('billing_checkout_countries', '["ZA"]'),
  ('billing_min_charge_minor', '500'), ('billing_card_check_minor', '500');

insert into public.resellers (id, tenant_id, name, email, slug) values
  ('a0000000-0000-4000-8000-0000000000e1', 'pb-reseller', 'PB Reseller', 'r@pb.test', 'pb-reseller');

insert into public.billing_accounts (id, kind, name, status, country_code, currency, billing_email) values
  -- e1: goes through the whole cycle.
  ('d0000000-0000-4000-8000-0000000000e1', 'direct', 'Cycle', 'unpaid', 'ZA', 'ZAR', 'cycle@pb.test'),
  -- e2: active agency with two widgets, no saved card.
  ('d0000000-0000-4000-8000-0000000000e2', 'direct', 'Agency', 'active', 'ZA', 'ZAR', 'agency@pb.test'),
  -- e3: ended 91 days before the purge; e4: ended 89 days before.
  ('d0000000-0000-4000-8000-0000000000e3', 'direct', 'Old end', 'ended', 'ZA', 'ZAR', 'old@pb.test'),
  ('d0000000-0000-4000-8000-0000000000e4', 'direct', 'Recent end', 'ended', 'ZA', 'ZAR', 'recent@pb.test'),
  -- e5: reseller managed, never billed or purged.
  ('d0000000-0000-4000-8000-0000000000e5', 'reseller_managed', 'Managed', 'managed', 'ZA', 'ZAR', 'm@pb.test'),
  -- e6: abroad.
  ('d0000000-0000-4000-8000-0000000000e6', 'direct', 'Abroad', 'unpaid', 'US', 'USD', 'us@pb.test');

update public.billing_accounts set plan_key = 'agency' where id = 'd0000000-0000-4000-8000-0000000000e2';

insert into public.tenants (id, tenant_id, name, email, reseller_id, billing_account_id) values
  ('b0000000-0000-4000-8000-0000000000e1', 'pb-cycle', 'Cycle', 'c@pb.test',
   'a0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e1'),
  ('b0000000-0000-4000-8000-0000000000e2', 'pb-agency-1', 'Agency 1', 'a1@pb.test',
   'a0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e2'),
  ('b0000000-0000-4000-8000-0000000000e3', 'pb-agency-2', 'Agency 2', 'a2@pb.test',
   'a0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e2'),
  ('b0000000-0000-4000-8000-0000000000e4', 'pb-old', 'Old', 'o@pb.test',
   'a0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e3'),
  ('b0000000-0000-4000-8000-0000000000e5', 'pb-recent', 'Recent', 'n@pb.test',
   'a0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e4'),
  ('b0000000-0000-4000-8000-0000000000e6', 'pb-managed', 'Managed', 'mm@pb.test',
   'a0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e5');

insert into public.billing_subscriptions
  (account_id, plan_key, currency, amount_minor, period_anchor, current_period_start, current_period_end,
   ended_at)
values
  ('d0000000-0000-4000-8000-0000000000e2', 'agency', 'ZAR', 699900,
   '2027-01-01Z', '2027-01-01Z', '2027-02-01Z', null),
  ('d0000000-0000-4000-8000-0000000000e3', 'starter', 'ZAR', 49900,
   '2026-12-01Z', '2026-12-01Z', '2027-01-01Z', '2027-01-01Z'),
  ('d0000000-0000-4000-8000-0000000000e4', 'starter', 'ZAR', 49900,
   '2026-12-03Z', '2026-12-03Z', '2027-01-03Z', '2027-01-03Z');

insert into auth.users (id, email) values
  ('c0000000-0000-4000-8000-0000000000e9', 'owner@pb.test');
insert into public.action_logs (action_id, tenant_id, user_id, source) values
  ('test', 'b0000000-0000-4000-8000-0000000000e4', 'c0000000-0000-4000-8000-0000000000e9', 'test');

set local role service_role;

-- ── 4. Checkout is for South Africa only, and only for direct accounts ─────
do $$
begin
  if not public.billing_checkout_allowed('ZA') or not public.billing_checkout_allowed(' za ') then
    raise exception 'FAIL: South Africa cannot check out';
  end if;
  if public.billing_checkout_allowed('US') or public.billing_checkout_allowed(null) then
    raise exception 'FAIL: checkout is open outside South Africa';
  end if;
  begin
    perform public.billing_begin_payment('d0000000-0000-4000-8000-0000000000e5', 'subscribe', 'checkout',
                                         'starter', null, '2027-01-31 09:00Z');
    raise exception 'FAIL: a reseller-managed account could be billed';
  exception when sqlstate '55000' then null;
  end;
end $$;

-- ── 5. First payment: wrong amounts are refunded, a second tab is refunded ─
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e1';
  r record;
  ref_a text;
  ref_b text;
  res jsonb;
  s record;
  ba record;
begin
  select * into r from public.billing_begin_payment(a, 'subscribe', 'checkout', 'starter', null, '2027-01-31 09:00Z');
  if r.status <> 'pending' or r.amount_minor <> 49900 or r.currency <> 'ZAR' or r.email <> 'cycle@pb.test' then
    raise exception 'FAIL: the first payment intent is wrong: %', row_to_json(r);
  end if;
  ref_a := r.reference;
  select * into r from public.billing_begin_payment(a, 'subscribe', 'checkout', 'starter', null, '2027-01-31 09:05Z');
  ref_b := r.reference;

  -- Paystack reports a different amount: never applied, refunded.
  res := public.billing_apply_payment(jsonb_build_object(
    'reference', ref_a, 'amount_minor', 100, 'currency', 'ZAR', 'paid_at', '2027-01-31 09:10Z',
    'transaction_id', 'tx-a', 'customer_code', 'CUS_e1',
    'authorization', jsonb_build_object('code', 'AUTH_a', 'reusable', true, 'brand', 'visa', 'last4', '1111',
                                        'exp_month', '1', 'exp_year', '2030')));
  if res->>'result' <> 'refund' then
    raise exception 'FAIL: a payment with the wrong amount was not refused: %', res;
  end if;
  if (select status from public.billing_accounts where id = a) <> 'unpaid' then
    raise exception 'FAIL: a wrong amount activated the account';
  end if;

  res := public.billing_apply_payment(jsonb_build_object(
    'reference', ref_b, 'amount_minor', 49900, 'currency', 'zar', 'paid_at', '2027-01-31 10:00Z',
    'transaction_id', 'tx-b', 'customer_code', 'CUS_e1',
    'authorization', jsonb_build_object('code', 'AUTH_b', 'reusable', true, 'brand', 'visa', 'last4', '4081',
                                        'exp_month', '9', 'exp_year', '2031')));
  if res->>'result' <> 'applied' then
    raise exception 'FAIL: the first payment was not applied: %', res;
  end if;
  select * into ba from public.billing_accounts where id = a;
  if ba.status <> 'active' or ba.plan_key <> 'starter' or ba.provider <> 'paystack'
     or ba.provider_customer_id <> 'CUS_e1' or ba.provider_auth_code <> 'AUTH_b'
     or ba.card_last4 <> '4081' or ba.card_exp <> '09/31' then
    raise exception 'FAIL: the account after the first payment is wrong: %', row_to_json(ba);
  end if;
  select * into s from public.billing_subscriptions where account_id = a;
  if s.period_anchor <> '2027-01-31 10:00Z' or s.current_period_end <> '2027-02-28 10:00Z'
     or s.amount_minor <> 49900 or s.generation <> 1 then
    raise exception 'FAIL: the billing cycle is wrong: %', row_to_json(s);
  end if;

  -- A repeated webhook changes nothing.
  res := public.billing_apply_payment(jsonb_build_object(
    'reference', ref_b, 'amount_minor', 49900, 'currency', 'ZAR', 'paid_at', '2027-01-31 10:00Z'));
  if res->>'result' <> 'already_applied' then
    raise exception 'FAIL: a repeated payment was applied twice: %', res;
  end if;
  if (select count(*) from public.billing_emails where account_id = a and kind = 'payment_succeeded') <> 1 then
    raise exception 'FAIL: the payment email is not queued exactly once';
  end if;

  begin
    perform public.billing_begin_payment(a, 'subscribe', 'checkout', 'growth', null, '2027-02-01Z');
    raise exception 'FAIL: an active account could subscribe again';
  exception when sqlstate '55000' then null;
  end;

  -- The usage period is the billing period.
  select * into r from public.usage_period_bounds(a);
  if r.period_start <> (select period_start from public.billing_period_at(s.period_anchor, now()))
     or r.period_end <> (select period_end from public.billing_period_at(s.period_anchor, now())) then
    raise exception 'FAIL: usage is not counted per billing period';
  end if;
end $$;

-- ── 6. A second checkout tab paid too: refunded ────────────────────────────
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e6';
  r record;
  r2 record;
  res jsonb;
begin
  -- (Abroad accounts are refused by the API before this; here only the
  -- double payment is tested.)
  select * into r from public.billing_begin_payment(a, 'subscribe', 'checkout', 'starter', null, '2027-01-31Z');
  select * into r2 from public.billing_begin_payment(a, 'subscribe', 'checkout', 'starter', null, '2027-01-31Z');
  if r.amount_minor <> 2900 or r.currency <> 'USD' then
    raise exception 'FAIL: the USD price is wrong';
  end if;
  res := public.billing_apply_payment(jsonb_build_object('reference', r.reference, 'amount_minor', 2900,
                                      'currency', 'USD', 'paid_at', '2027-01-31 01:00Z'));
  res := public.billing_apply_payment(jsonb_build_object('reference', r2.reference, 'amount_minor', 2900,
                                      'currency', 'USD', 'paid_at', '2027-01-31 01:01Z'));
  if res->>'result' <> 'refund' then
    raise exception 'FAIL: a second payment for the same plan was not refunded: %', res;
  end if;
  if (select refund_status from public.billing_payments where reference = r2.reference) <> 'needed' then
    raise exception 'FAIL: the double payment is not marked for refund';
  end if;
end $$;

-- ── 7. Renewal fails: past due, retries on days 1, 3 and 6, suspended ──────
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e1';
  t1 timestamptz := '2027-02-28 10:00Z';
  r record;
  s record;
  res jsonb;
begin
  if exists (select 1 from public.billing_due_renewals(t1 - interval '1 second') d where d.account_id = a) then
    raise exception 'FAIL: a renewal is due before the period ends';
  end if;
  if not exists (select 1 from public.billing_due_renewals(t1) d where d.account_id = a) then
    raise exception 'FAIL: the renewal is not due at the period end';
  end if;

  select * into r from public.billing_begin_payment(a, 'renewal', 'saved_card', null, null, t1);
  if r.status <> 'pending' or r.amount_minor <> 49900 or r.authorization_code <> 'AUTH_b' then
    raise exception 'FAIL: the renewal intent is wrong: %', row_to_json(r);
  end if;
  begin
    perform public.billing_begin_payment(a, 'renewal', 'saved_card', null, null, t1);
    raise exception 'FAIL: the card could be charged twice at once';
  exception when sqlstate '23505' then null;
  end;
  if exists (select 1 from public.billing_due_renewals(t1) d where d.account_id = a) then
    raise exception 'FAIL: a renewal being charged is listed as due again';
  end if;

  -- A saved-card charge that never finished (timed out) counts as declined.
  res := public.billing_fail_payment(r.reference, 'Not completed', true, t1);
  if (select status from public.billing_payments where reference = r.reference) <> 'failed' then
    raise exception 'FAIL: a timed-out saved-card charge was not recorded as failed';
  end if;
  select * into s from public.billing_subscriptions where account_id = a;
  if (select status from public.billing_accounts where id = a) <> 'past_due'
     or s.grace_until <> t1 + interval '7 days' or s.next_retry_at <> t1 + interval '1 day'
     or s.retry_count <> 0 then
    raise exception 'FAIL: the first failed renewal: %', row_to_json(s);
  end if;
  if not exists (select 1 from public.billing_emails where account_id = a and kind = 'payment_failed') then
    raise exception 'FAIL: no payment failed email';
  end if;
  -- Past due stays live (the widget keeps working during grace).
  if not public.billing_status_is_live('past_due') then
    raise exception 'FAIL: a past due widget is not live';
  end if;

  begin
    perform public.billing_begin_payment(a, 'renewal', 'saved_card', null, null, t1 + interval '12 hours');
    raise exception 'FAIL: a retry ran before its day';
  exception when sqlstate '55000' then null;
  end;

  -- Day 1 and day 3 retries fail.
  select * into r from public.billing_begin_payment(a, 'renewal', 'saved_card', null, null, t1 + interval '1 day');
  perform public.billing_fail_payment(r.reference, 'Declined', false, t1 + interval '1 day');
  select * into s from public.billing_subscriptions where account_id = a;
  if s.retry_count <> 1 or s.next_retry_at <> t1 + interval '3 days' then
    raise exception 'FAIL: after the day 1 retry: %', row_to_json(s);
  end if;
  select * into r from public.billing_begin_payment(a, 'renewal', 'saved_card', null, null, t1 + interval '3 days');
  perform public.billing_fail_payment(r.reference, 'Declined', false, t1 + interval '3 days');
  select * into s from public.billing_subscriptions where account_id = a;
  if s.retry_count <> 2 or s.next_retry_at <> t1 + interval '6 days' then
    raise exception 'FAIL: after the day 3 retry: %', row_to_json(s);
  end if;
  -- Day 6, the last retry, fails: no more retries, the overdue warning.
  select * into r from public.billing_begin_payment(a, 'renewal', 'saved_card', null, null, t1 + interval '6 days');
  perform public.billing_fail_payment(r.reference, 'Declined', false, t1 + interval '6 days');
  select * into s from public.billing_subscriptions where account_id = a;
  if s.retry_count <> 3 or s.next_retry_at is not null then
    raise exception 'FAIL: after the last retry: %', row_to_json(s);
  end if;
  if not exists (select 1 from public.billing_emails where account_id = a and kind = 'subscription_ending'
                   and data->>'reason' = 'payment_overdue') then
    raise exception 'FAIL: no overdue warning after the last retry';
  end if;
  if exists (select 1 from public.billing_due_renewals(t1 + interval '6 days 12 hours') d where d.account_id = a) then
    raise exception 'FAIL: a retry is due after the last retry';
  end if;

  -- Still inside grace: no change. At the end of grace: suspended.
  perform public.billing_lifecycle_tick(t1 + interval '6 days 23 hours');
  if (select status from public.billing_accounts where id = a) <> 'past_due' then
    raise exception 'FAIL: suspended before the grace period ended';
  end if;
  res := public.billing_lifecycle_tick(t1 + interval '7 days');
  if (select status from public.billing_accounts where id = a) <> 'suspended' or (res->>'suspended')::int < 1 then
    raise exception 'FAIL: not suspended at the end of grace';
  end if;
  if (select conversations_included from public.account_allowance(a)) <> 0 then
    raise exception 'FAIL: a suspended account still has an allowance';
  end if;
  if public.billing_status_is_live('suspended') then
    raise exception 'FAIL: a suspended widget is live';
  end if;

  -- Packs cannot be bought instead of paying.
  begin
    perform public.billing_begin_payment(a, 'pack', 'checkout', null, 'conversations_1000', t1 + interval '8 days');
    raise exception 'FAIL: a suspended account could buy a pack';
  exception when sqlstate '55000' then null;
  end;
end $$;

-- ── 8. The customer pays the overdue period: a new cycle starts ────────────
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e1';
  paid timestamptz := '2027-03-10 12:00Z';
  r record;
  s record;
  res jsonb;
begin
  select * into r from public.billing_begin_payment(a, 'renewal', 'checkout', null, null, paid);
  res := public.billing_apply_payment(jsonb_build_object(
    'reference', r.reference, 'amount_minor', 49900, 'currency', 'ZAR', 'paid_at', paid,
    'customer_code', 'CUS_e1',
    'authorization', jsonb_build_object('code', 'AUTH_new', 'reusable', true, 'brand', 'mastercard',
                                        'last4', '5555', 'exp_month', '11', 'exp_year', '2032')));
  if res->>'result' <> 'applied' then
    raise exception 'FAIL: the late payment was not applied: %', res;
  end if;
  select * into s from public.billing_subscriptions where account_id = a;
  if (select status from public.billing_accounts where id = a) <> 'active'
     or s.period_anchor <> paid or s.current_period_end <> '2027-04-10 12:00Z'
     or s.past_due_since is not null or s.suspended_at is not null or s.retry_count <> 0 then
    raise exception 'FAIL: after the late payment: %', row_to_json(s);
  end if;
  if (select provider_auth_code from public.billing_accounts where id = a) <> 'AUTH_new' then
    raise exception 'FAIL: the new card was not saved';
  end if;
end $$;

-- ── 9. Upgrade now (prorated), downgrade at renewal ────────────────────────
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e1';
  mid timestamptz := '2027-03-25 12:00Z';
  res jsonb;
  r record;
  s record;
  expected bigint;
begin
  expected := public.billing_upgrade_amount(49900, 129900, '2027-03-10 12:00Z', '2027-04-10 12:00Z', mid);
  res := public.billing_change_plan(a, 'growth', mid);
  if res->>'action' <> 'charge' or (res->>'amount_minor')::bigint <> expected then
    raise exception 'FAIL: the upgrade quote is wrong: % (expected %)', res, expected;
  end if;
  select * into r from public.billing_begin_payment(a, 'upgrade', 'saved_card', 'growth', null, mid);
  if r.amount_minor <> expected then
    raise exception 'FAIL: the upgrade charge differs from its quote';
  end if;
  res := public.billing_apply_payment(jsonb_build_object('reference', r.reference, 'amount_minor', expected,
                                      'currency', 'ZAR', 'paid_at', mid));
  select * into s from public.billing_subscriptions where account_id = a;
  if res->>'result' <> 'applied' or s.plan_key <> 'growth' or s.amount_minor <> 129900
     or (select plan_key from public.billing_accounts where id = a) <> 'growth' then
    raise exception 'FAIL: the upgrade was not applied: %', res;
  end if;
  if (select conversations_included from public.account_allowance(a)) <> 2000 then
    raise exception 'FAIL: the upgrade did not lift the allowance at once';
  end if;
  -- The period did not move.
  if s.current_period_end <> '2027-04-10 12:00Z' then
    raise exception 'FAIL: the upgrade moved the renewal date';
  end if;

  -- Downgrade: scheduled, nothing changes now.
  res := public.billing_change_plan(a, 'starter', mid + interval '1 day');
  if res->>'action' <> 'scheduled' or (select plan_key from public.billing_accounts where id = a) <> 'growth' then
    raise exception 'FAIL: the downgrade did not wait for the renewal: %', res;
  end if;

  -- The renewal charges the new plan and switches.
  select * into r from public.billing_begin_payment(a, 'renewal', 'saved_card', null, null, '2027-04-10 12:00Z');
  if r.amount_minor <> 49900 then
    raise exception 'FAIL: the renewal after a downgrade charged %', r.amount_minor;
  end if;
  res := public.billing_apply_payment(jsonb_build_object('reference', r.reference, 'amount_minor', 49900,
                                      'currency', 'ZAR', 'paid_at', '2027-04-10 12:01Z'));
  select * into s from public.billing_subscriptions where account_id = a;
  if res->>'result' <> 'applied' or s.plan_key <> 'starter' or s.scheduled_plan_key is not null
     or s.current_period_start <> '2027-04-10 12:00Z' or s.current_period_end <> '2027-05-10 12:00Z' then
    raise exception 'FAIL: the renewal after a downgrade: %', row_to_json(s);
  end if;
end $$;

-- ── 10. A downgrade below the account's widget count is refused ────────────
do $$
begin
  perform public.billing_change_plan('d0000000-0000-4000-8000-0000000000e2', 'starter', '2027-01-15Z');
  raise exception 'FAIL: an agency with two widgets could move to a one-widget plan';
exception when sqlstate '55000' then null;
end $$;

-- ── 11. No saved card: the renewal fails at once ───────────────────────────
do $$
declare
  r record;
begin
  select * into r from public.billing_begin_payment('d0000000-0000-4000-8000-0000000000e2', 'renewal',
                                                     'saved_card', null, null, '2027-02-01Z');
  if r.status <> 'failed' or (select status from public.billing_accounts
                                where id = 'd0000000-0000-4000-8000-0000000000e2') <> 'past_due' then
    raise exception 'FAIL: a renewal with no card did not fail into past due';
  end if;
end $$;

-- ── 11b. Suspended for 30 days: ended ──────────────────────────────────────
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e2';
begin
  perform public.billing_lifecycle_tick('2027-02-08Z');
  if (select status from public.billing_accounts where id = a) <> 'suspended' then
    raise exception 'FAIL: the agency was not suspended after grace';
  end if;
  perform public.billing_lifecycle_tick('2027-03-09 23:00Z');
  if (select status from public.billing_accounts where id = a) <> 'suspended' then
    raise exception 'FAIL: ended before 30 days of suspension';
  end if;
  perform public.billing_lifecycle_tick('2027-03-10Z');
  if (select status from public.billing_accounts where id = a) <> 'ended' then
    raise exception 'FAIL: not ended 30 days after suspension';
  end if;
end $$;

-- ── 12. Packs ──────────────────────────────────────────────────────────────
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e1';
  at timestamptz := '2027-04-20 08:00Z';
  r record;
  res jsonb;
  c record;
begin
  select * into r from public.billing_begin_payment(a, 'pack', 'saved_card', null, 'conversations_1000', at);
  if r.amount_minor <> 49900 then
    raise exception 'FAIL: the conversations pack costs %', r.amount_minor;
  end if;
  begin
    perform public.billing_begin_payment(a, 'pack', 'saved_card', null, 'conversations_1000', at + interval '5 seconds');
    raise exception 'FAIL: a double click bought the pack twice';
  exception when sqlstate '23505' then null;
  end;
  res := public.billing_apply_payment(jsonb_build_object('reference', r.reference, 'amount_minor', 49900,
                                      'currency', 'ZAR', 'paid_at', at));
  res := public.billing_apply_payment(jsonb_build_object('reference', r.reference, 'amount_minor', 49900,
                                      'currency', 'ZAR', 'paid_at', at));
  select * into c from public.usage_credits where account_id = a and source = 'pack';
  if (select count(*) from public.usage_credits where account_id = a and source = 'pack') <> 1
     or c.metric <> 'conversation' or c.quantity_total <> 1000 or c.expires_at <> at + interval '365 days' then
    raise exception 'FAIL: the pack credit is wrong: %', row_to_json(c);
  end if;
  -- A pack does not change the saved card.
  if (select provider_auth_code from public.billing_accounts where id = a) <> 'AUTH_new' then
    raise exception 'FAIL: a pack changed the saved card';
  end if;

  begin
    perform public.billing_begin_payment('d0000000-0000-4000-8000-0000000000e3', 'pack', 'checkout', null,
                                         'voice_100', at);
    raise exception 'FAIL: an ended account could buy a pack';
  exception when sqlstate '55000' then null;
  end;
end $$;

-- ── 13. A new card is saved by a small charge that is refunded ─────────────
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e1';
  r record;
  res jsonb;
begin
  select * into r from public.billing_begin_payment(a, 'card_check', 'checkout', null, null, '2027-04-21Z');
  if r.amount_minor <> 500 then
    raise exception 'FAIL: the card check is not the setting';
  end if;
  res := public.billing_apply_payment(jsonb_build_object(
    'reference', r.reference, 'amount_minor', 500, 'currency', 'ZAR', 'paid_at', '2027-04-21Z',
    'authorization', jsonb_build_object('code', 'AUTH_card', 'reusable', true, 'brand', 'visa', 'last4', '0002',
                                        'exp_month', '3', 'exp_year', '2033')));
  if res->>'result' <> 'refund' or (select card_last4 from public.billing_accounts where id = a) <> '0002'
     or (select refund_status from public.billing_payments where reference = r.reference) <> 'needed' then
    raise exception 'FAIL: the card check: %', res;
  end if;
  -- A card that cannot be charged again is not saved.
  select * into r from public.billing_begin_payment(a, 'card_check', 'checkout', null, null, '2027-04-22Z');
  perform public.billing_apply_payment(jsonb_build_object(
    'reference', r.reference, 'amount_minor', 500, 'currency', 'ZAR', 'paid_at', '2027-04-22Z',
    'authorization', jsonb_build_object('code', 'AUTH_once', 'reusable', false, 'last4', '9999')));
  if (select provider_auth_code from public.billing_accounts where id = a) <> 'AUTH_card' then
    raise exception 'FAIL: a card that cannot be reused was saved';
  end if;
end $$;

-- ── 14. A checkout the customer left changes nothing ───────────────────────
do $$
declare
  r record;
  res jsonb;
begin
  select * into r from public.billing_begin_payment('d0000000-0000-4000-8000-0000000000e4', 'subscribe',
                                                     'checkout', 'starter', null, '2027-04-01Z');
  res := public.billing_fail_payment(r.reference, 'Abandoned', true, '2027-04-01 01:00Z');
  if (select status from public.billing_accounts where id = 'd0000000-0000-4000-8000-0000000000e4') <> 'ended'
     or (select status from public.billing_payments where reference = r.reference) <> 'abandoned' then
    raise exception 'FAIL: an abandoned checkout changed the account';
  end if;
  if public.billing_fail_payment(r.reference, 'again', false, '2027-04-01 02:00Z')->>'result' <> 'already_settled' then
    raise exception 'FAIL: a settled payment was failed again';
  end if;
  if public.billing_apply_payment(jsonb_build_object('reference', 'nope'))->>'result' <> 'unknown' then
    raise exception 'FAIL: an unknown reference was not reported';
  end if;
end $$;

-- ── 15. Cancel, undo, cancel, end, subscribe again ─────────────────────────
do $$
declare
  a uuid := 'd0000000-0000-4000-8000-0000000000e1';
  res jsonb;
  r record;
begin
  res := public.billing_set_cancel(a, true, '2027-04-25Z');
  if (select status from public.billing_accounts where id = a) <> 'ending'
     or not public.billing_status_is_live('ending') then
    raise exception 'FAIL: a cancelled plan is not live to the end of the period';
  end if;
  if exists (select 1 from public.billing_due_renewals('2027-05-10 12:00Z') d where d.account_id = a) then
    raise exception 'FAIL: a cancelled plan is renewed';
  end if;
  res := public.billing_set_cancel(a, false, '2027-04-26Z');
  if (select status from public.billing_accounts where id = a) <> 'active' then
    raise exception 'FAIL: the cancellation could not be undone';
  end if;
  perform public.billing_set_cancel(a, true, '2027-04-27Z');
  begin
    perform public.billing_change_plan(a, 'growth', '2027-04-28Z');
    raise exception 'FAIL: a cancelled plan could be changed';
  exception when sqlstate '55000' then null;
  end;

  perform public.billing_lifecycle_tick('2027-05-10 11:59Z');
  if (select status from public.billing_accounts where id = a) <> 'ending' then
    raise exception 'FAIL: ended before the period ended';
  end if;
  perform public.billing_lifecycle_tick('2027-05-10 12:00Z');
  if (select status from public.billing_accounts where id = a) <> 'ended'
     or not exists (select 1 from public.billing_emails where account_id = a and kind = 'subscription_ended') then
    raise exception 'FAIL: not ended at the period end';
  end if;
  begin
    perform public.billing_set_cancel(a, false, '2027-05-11Z');
    raise exception 'FAIL: an ended plan could be undone';
  exception when sqlstate '55000' then null;
  end;

  select * into r from public.billing_begin_payment(a, 'subscribe', 'checkout', 'pro', null, '2027-05-12Z');
  res := public.billing_apply_payment(jsonb_build_object('reference', r.reference, 'amount_minor', 299900,
                                      'currency', 'ZAR', 'paid_at', '2027-05-12Z'));
  if res->>'result' <> 'applied' or (select generation from public.billing_subscriptions where account_id = a) <> 2
     or (select status from public.billing_accounts where id = a) <> 'active' then
    raise exception 'FAIL: subscribing again after the end: %', res;
  end if;
end $$;

-- ── 17. Data is deleted 90 days after the end, never for managed accounts ──
do $$
declare
  n integer;
begin
  select count(*) into n from public.billing_purge_ended(true, '2027-04-02Z');
  if n <> 1 or not exists (select 1 from public.billing_purge_ended(true, '2027-04-02Z') p
                            where p.account_id = 'd0000000-0000-4000-8000-0000000000e3' and p.widgets = 1) then
    raise exception 'FAIL: the dry run does not list only the account ended over 90 days ago';
  end if;
  if not exists (select 1 from public.tenants where id = 'b0000000-0000-4000-8000-0000000000e4') then
    raise exception 'FAIL: the dry run deleted data';
  end if;

  perform public.billing_purge_ended(false, '2027-04-02Z');
  if exists (select 1 from public.tenants where id = 'b0000000-0000-4000-8000-0000000000e4')
     or exists (select 1 from public.action_logs where tenant_id = 'b0000000-0000-4000-8000-0000000000e4') then
    raise exception 'FAIL: the old account''s widget was not deleted';
  end if;
  if (select purged_at from public.billing_accounts where id = 'd0000000-0000-4000-8000-0000000000e3') is null then
    raise exception 'FAIL: the purge is not recorded';
  end if;
  if not exists (select 1 from public.tenants where id = 'b0000000-0000-4000-8000-0000000000e5')
     or not exists (select 1 from public.tenants where id = 'b0000000-0000-4000-8000-0000000000e6') then
    raise exception 'FAIL: the purge deleted a recent or managed account''s widget';
  end if;
  if exists (select 1 from public.billing_purge_ended(true, '2027-04-03Z') p
              where p.account_id = 'd0000000-0000-4000-8000-0000000000e3') then
    raise exception 'FAIL: a purged account is purged again';
  end if;
end $$;

-- ── 18. Malformed settings are errors, not silent defaults ─────────────────
do $$
begin
  update public.platform_settings set value = '[1, "x"]' where key = 'billing_retry_days';
  begin
    perform public.platform_setting_int_array('billing_retry_days');
    raise exception 'FAIL: a malformed retry list was accepted';
  exception when sqlstate '22023' then null;
  end;
end $$;

reset role;
rollback;

select 'paystack billing tests passed' as result;
