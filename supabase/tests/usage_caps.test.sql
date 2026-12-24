-- ============================================================================
-- Plans, metering and caps tests (self-serve plan, phase 4)
-- ============================================================================
-- Run against a database with every migration applied:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/usage_caps.test.sql
-- Data changes run in a transaction that is rolled back.
--
-- Privileges are read from the catalog, never by calling a function as a role
-- that lacks them: on Supabase's Postgres 17 image, catching "permission denied
-- for function" in a PL/pgSQL exception block kills the database server.
-- ============================================================================

-- ── 1. Who may run the functions and read the tables ───────────────────────
do $$
declare
  fn text;
  tbl text;
begin
  foreach fn in array array[
    'public.platform_setting_int(text)',
    'public.usage_period_bounds(uuid)',
    'public.account_allowance(uuid)',
    'public.get_usage_state(uuid)',
    'public.record_usage(uuid, uuid, text, bigint, text)',
    'public.release_usage_alert(uuid, text, text)',
    'public.widget_begin_turn(uuid, uuid, text)'
  ] loop
    if has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute') then
      raise exception 'FAIL: % must be server only', fn;
    end if;
    if not has_function_privilege('service_role', fn, 'execute') then
      raise exception 'FAIL: the server cannot run %', fn;
    end if;
  end loop;

  foreach tbl in array array['public.metered_conversations', 'public.usage_cost_log', 'public.widget_threads'] loop
    if has_table_privilege('anon', tbl, 'select') or has_table_privilege('authenticated', tbl, 'select')
       or has_table_privilege('anon', tbl, 'insert') or has_table_privilege('authenticated', tbl, 'insert') then
      raise exception 'FAIL: % must be server only', tbl;
    end if;
    if not has_table_privilege('service_role', tbl, 'insert') then
      raise exception 'FAIL: the server cannot write %', tbl;
    end if;
  end loop;

  foreach tbl in array array['public.usage_counters', 'public.usage_credits'] loop
    if has_table_privilege('anon', tbl, 'select') then
      raise exception 'FAIL: signed-out visitors can read %', tbl;
    end if;
    if has_table_privilege('authenticated', tbl, 'insert') or has_table_privilege('authenticated', tbl, 'update') then
      raise exception 'FAIL: signed-in users can change %', tbl;
    end if;
  end loop;

  if not has_table_privilege('anon', 'public.plans', 'select') then
    raise exception 'FAIL: the pricing page cannot read plans signed out';
  end if;
  if has_column_privilege('anon', 'public.plan_prices', 'provider_price_ref', 'select') then
    raise exception 'FAIL: provider price references must stay server side';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.usage_cost_log'::regclass) then
    raise exception 'FAIL: usage_cost_log has row level security off';
  end if;
end $$;

-- ── 2. Seeded plans and prices ─────────────────────────────────────────────
do $$
begin
  if (select count(*) from public.plans where key in ('starter', 'growth', 'pro', 'agency')) <> 4 then
    raise exception 'FAIL: the four plans are not seeded';
  end if;
  if not exists (
    select 1 from public.plans
     where key = 'starter' and conversations_included = 500 and voice_seconds_included = 6000
       and max_widgets = 1 and max_domains_per_widget = 1 and features->>'badge_off' = 'false'
  ) then
    raise exception 'FAIL: starter limits differ from the plan';
  end if;
  if not exists (
    select 1 from public.plans
     where key = 'agency' and conversations_included = 15000 and voice_seconds_included = 180000
       and max_widgets = 10 and max_domains_per_widget = 2 and allowance_shared
       and features->>'workspace_switcher' = 'true'
  ) then
    raise exception 'FAIL: agency limits differ from the plan';
  end if;
  if (select count(*) from public.plan_prices where provider_price_ref is null
        and plan_key in ('starter', 'growth', 'pro', 'agency')) <> 8 then
    raise exception 'FAIL: expected 8 ZAR and USD prices without a provider reference';
  end if;
  if (select amount_minor from public.plan_prices where plan_key = 'growth' and currency = 'ZAR') <> 129900 then
    raise exception 'FAIL: growth ZAR price differs from the plan';
  end if;
  if (select count(*) from public.platform_settings where key in ('widget_kb_char_budget',
      'widget_history_messages', 'widget_reasoning_effort', 'widget_model',
      'widget_turns_per_conversation', 'widget_thread_turn_cap', 'widget_new_threads_per_ip_daily',
      'preview_conversations', 'preview_voice_seconds')) <> 9 then
    raise exception 'FAIL: the widget cost settings are not seeded';
  end if;
end $$;

begin;

-- ── Fixtures (as the database owner) ──────────────────────────────────────

-- Known settings, whatever the database had.
delete from public.platform_settings where key in (
  'widget_turns_per_conversation', 'widget_thread_turn_cap', 'widget_new_threads_per_ip_daily',
  'preview_conversations', 'preview_voice_seconds');
insert into public.platform_settings (key, value) values
  ('widget_turns_per_conversation', '10'), ('widget_thread_turn_cap', '40'),
  ('widget_new_threads_per_ip_daily', '10'),
  ('preview_conversations', '20'), ('preview_voice_seconds', '300');

-- A small test plan so allowances run out in a few calls.
insert into public.plans (key, name, sort_order, conversations_included, voice_seconds_included,
                          max_widgets, max_domains_per_widget)
values ('test_small', 'Test small', 99, 5, 100, 1, 1),
       ('test_one', 'Test one', 98, 1, 10, 1, 1);

insert into public.resellers (id, tenant_id, name, email, slug) values
  ('a0000000-0000-4000-8000-0000000000f1', 'uc-reseller', 'UC Reseller', 'r@uc.test', 'uc-reseller');

insert into public.billing_accounts (id, kind, name, status, plan_key) values
  ('d0000000-0000-4000-8000-0000000000f1', 'direct', 'Active small', 'active', 'test_small'),
  ('d0000000-0000-4000-8000-0000000000f2', 'direct', 'Unpaid', 'unpaid', null),
  ('d0000000-0000-4000-8000-0000000000f3', 'reseller_managed', 'Managed', 'managed', null),
  ('d0000000-0000-4000-8000-0000000000f4', 'direct', 'Suspended', 'suspended', 'test_small'),
  ('d0000000-0000-4000-8000-0000000000f5', 'direct', 'Active one', 'active', 'test_one'),
  ('d0000000-0000-4000-8000-0000000000f6', 'direct', 'Active no plan', 'active', null);

insert into public.tenants (id, tenant_id, name, email, reseller_id, billing_account_id) values
  ('b0000000-0000-4000-8000-0000000000f1', 'uc-active', 'Active', 'a@uc.test',
   'a0000000-0000-4000-8000-0000000000f1', 'd0000000-0000-4000-8000-0000000000f1'),
  ('b0000000-0000-4000-8000-0000000000f2', 'uc-unpaid', 'Unpaid', 'u@uc.test',
   'a0000000-0000-4000-8000-0000000000f1', 'd0000000-0000-4000-8000-0000000000f2'),
  ('b0000000-0000-4000-8000-0000000000f3', 'uc-managed', 'Managed', 'm@uc.test',
   'a0000000-0000-4000-8000-0000000000f1', 'd0000000-0000-4000-8000-0000000000f3'),
  ('b0000000-0000-4000-8000-0000000000f4', 'uc-suspended', 'Suspended', 's@uc.test',
   'a0000000-0000-4000-8000-0000000000f1', 'd0000000-0000-4000-8000-0000000000f4'),
  ('b0000000-0000-4000-8000-0000000000f5', 'uc-one', 'One', 'o@uc.test',
   'a0000000-0000-4000-8000-0000000000f1', 'd0000000-0000-4000-8000-0000000000f5');
insert into public.tenants (id, tenant_id, name, email, reseller_id) values
  ('b0000000-0000-4000-8000-0000000000f9', 'uc-demo', 'Demo', 'd@uc.test',
   'a0000000-0000-4000-8000-0000000000f1');
-- A trigger gives every new tenant an account; demo tenants made before
-- phase 2 have none.
update public.tenants set billing_account_id = null where id = 'b0000000-0000-4000-8000-0000000000f9';

set local role service_role;

-- ── 3. Counting a conversation twice records it once ───────────────────────
do $$
declare
  r jsonb;
begin
  r := public.record_usage('d0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-0000000000f1',
                           'conversation', 1, 'thread-a:0');
  if (r->>'recorded')::boolean is not true or (r->>'remaining')::int <> 4 or r->'alert' <> 'null'::jsonb then
    raise exception 'FAIL: first conversation: %', r;
  end if;
  r := public.record_usage('d0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-0000000000f1',
                           'conversation', 1, 'thread-a:0');
  if (r->>'recorded')::boolean is not false or (r->>'remaining')::int <> 4 then
    raise exception 'FAIL: a repeated conversation was recorded again: %', r;
  end if;
  if (select used from public.usage_counters
       where account_id = 'd0000000-0000-4000-8000-0000000000f1' and metric = 'conversation') <> 1 then
    raise exception 'FAIL: the counter shows the conversation twice';
  end if;
end $$;

-- ── 4. Alerts fire once; allowance then credit drawdown ────────────────────
do $$
declare
  r jsonb;
  i int;
  alerts text[] := '{}';
begin
  -- Expired credit is never drawn; current credit is drawn oldest expiry first.
  insert into public.usage_credits (account_id, metric, quantity_total, quantity_remaining, source, expires_at)
  values ('d0000000-0000-4000-8000-0000000000f1', 'conversation', 50, 50, 'grant', now() - interval '1 day'),
         ('d0000000-0000-4000-8000-0000000000f1', 'conversation', 3, 3, 'pack', now() + interval '300 days'),
         ('d0000000-0000-4000-8000-0000000000f1', 'conversation', 1, 1, 'pack', now() + interval '30 days');

  for i in 1..6 loop
    r := public.record_usage('d0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-0000000000f1',
                             'conversation', 1, 'thread-b:' || i);
    alerts := alerts || coalesce(r->>'alert', '-');
  end loop;
  -- Used 1 before: calls bring it to 2,3,4 (80%),5 (100%),6,7.
  if alerts <> array['-', '-', 'eighty', 'hundred', '-', '-'] then
    raise exception 'FAIL: alerts fired as %', alerts;
  end if;
  -- 7 used of 5: 2 from credit, the 30-day credit first.
  if (r->>'remaining')::int <> 2 then
    raise exception 'FAIL: remaining after drawdown is %', r->>'remaining';
  end if;
  if (select quantity_remaining from public.usage_credits
       where account_id = 'd0000000-0000-4000-8000-0000000000f1' and quantity_total = 1) <> 0
     or (select quantity_remaining from public.usage_credits
       where account_id = 'd0000000-0000-4000-8000-0000000000f1' and quantity_total = 3) <> 2
     or (select quantity_remaining from public.usage_credits
       where account_id = 'd0000000-0000-4000-8000-0000000000f1' and quantity_total = 50) <> 50 then
    raise exception 'FAIL: credit was drawn from the wrong rows';
  end if;
  if (select credit_used from public.usage_counters
       where account_id = 'd0000000-0000-4000-8000-0000000000f1' and metric = 'conversation') <> 2 then
    raise exception 'FAIL: credit_used is not 2';
  end if;

  -- A released alert fires again on the next usage.
  perform public.release_usage_alert('d0000000-0000-4000-8000-0000000000f1', 'conversation', 'hundred');
  r := public.record_usage('d0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-0000000000f1',
                           'conversation', 1, 'thread-b:7');
  if r->>'alert' is distinct from 'hundred' then
    raise exception 'FAIL: a released alert did not fire again: %', r;
  end if;
end $$;

-- ── 5. Voice seconds add up ────────────────────────────────────────────────
do $$
declare
  r jsonb;
  s jsonb;
begin
  r := public.record_usage('d0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-0000000000f1',
                           'voice_second', 30);
  r := public.record_usage('d0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-0000000000f1',
                           'voice_second', 45);
  s := public.get_usage_state('d0000000-0000-4000-8000-0000000000f1');
  if (s #>> '{metrics,voice_second,used}')::int <> 75 or (s #>> '{metrics,voice_second,remaining}')::int <> 25 then
    raise exception 'FAIL: voice seconds did not add up: %', s;
  end if;
  if r->'alert' <> 'null'::jsonb then
    raise exception 'FAIL: 75 of 100 voice seconds alerted: %', r;
  end if;
end $$;

do $$
declare
  r jsonb;
begin
  r := public.record_usage('d0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-0000000000f1',
                           'voice_second', 5);
  if r->>'alert' is distinct from 'eighty' then
    raise exception 'FAIL: 80 of 100 voice seconds did not alert: %', r;
  end if;
  begin
    perform public.record_usage('d0000000-0000-4000-8000-0000000000f1', null, 'conversation', 1, null);
    raise exception 'FAIL: a conversation without a key was recorded';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.record_usage('d0000000-0000-4000-8000-0000000000f1', null, 'voice_second', 0);
    raise exception 'FAIL: zero usage was recorded';
  exception when sqlstate '22023' then null;
  end;
end $$;

-- ── 6. Reseller-managed and demo tenants are never capped ─────────────────
do $$
declare
  r jsonb;
  t jsonb;
  i int;
begin
  for i in 1..3 loop
    r := public.record_usage('d0000000-0000-4000-8000-0000000000f3', 'b0000000-0000-4000-8000-0000000000f3',
                             'voice_second', 100000);
  end loop;
  if r->'remaining' <> 'null'::jsonb or r->'alert' <> 'null'::jsonb or (r->>'recorded')::boolean is not true then
    raise exception 'FAIL: a managed account was capped: %', r;
  end if;
  if (public.get_usage_state('d0000000-0000-4000-8000-0000000000f3')->>'capped')::boolean then
    raise exception 'FAIL: a managed account reads as capped';
  end if;
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f3', null, '10.0.0.1');
  if (t->>'ok')::boolean is not true or (t->>'capped')::boolean then
    raise exception 'FAIL: a managed widget turn was refused: %', t;
  end if;
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f9', null, '10.0.0.1');
  if (t->>'ok')::boolean is not true or t->'account_id' <> 'null'::jsonb then
    raise exception 'FAIL: a demo tenant without an account was refused: %', t;
  end if;
end $$;

-- ── 7. Unpaid accounts use the preview allowance; no alert emails ─────────
do $$
declare
  s jsonb;
  r jsonb;
  i int;
begin
  s := public.get_usage_state('d0000000-0000-4000-8000-0000000000f2');
  if (s #>> '{metrics,conversation,included}')::int <> 20 or (s #>> '{metrics,voice_second,included}')::int <> 300 then
    raise exception 'FAIL: unpaid allowance is not the preview allowance: %', s;
  end if;
  for i in 1..20 loop
    r := public.record_usage('d0000000-0000-4000-8000-0000000000f2', null, 'conversation', 1, 'preview:' || i);
    if r->'alert' <> 'null'::jsonb then
      raise exception 'FAIL: a preview account got a usage alert: %', r;
    end if;
  end loop;
  if (r->>'remaining')::int <> 0 then
    raise exception 'FAIL: preview remaining should be 0, got %', r;
  end if;
end $$;

-- ── 8. Turns: server thread ids, turn 11, the 40-turn cap ──────────────────
do $$
declare
  t jsonb;
  v_thread uuid;
  i int;
begin
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f3', null, '10.0.0.2');
  v_thread := (t->>'thread_id')::uuid;
  if (t->>'new_thread')::boolean is not true or (t->>'turn_index')::int <> 1
     or t->>'conversation_key' <> v_thread::text || ':0' or (t->>'new_conversation')::boolean is not true then
    raise exception 'FAIL: first turn: %', t;
  end if;

  for i in 2..11 loop
    t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f3', v_thread, '10.0.0.2');
    if i = 2 and ((t->>'new_conversation')::boolean or t->>'conversation_key' <> v_thread::text || ':0') then
      raise exception 'FAIL: turn 2 started a new conversation: %', t;
    end if;
    if i = 10 and t->>'conversation_key' <> v_thread::text || ':0' then
      raise exception 'FAIL: turn 10 left the first conversation: %', t;
    end if;
  end loop;
  if (t->>'turn_index')::int <> 11 or t->>'conversation_key' <> v_thread::text || ':1'
     or (t->>'new_conversation')::boolean is not true or (t->>'new_thread')::boolean then
    raise exception 'FAIL: turn 11 did not start a second billable conversation: %', t;
  end if;

  for i in 12..40 loop
    t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f3', v_thread, '10.0.0.2');
  end loop;
  if (t->>'ok')::boolean is not true then
    raise exception 'FAIL: turn 40 was refused: %', t;
  end if;
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f3', v_thread, '10.0.0.2');
  if (t->>'ok')::boolean or t->>'mode' <> 'thread_cap' then
    raise exception 'FAIL: turn 41 was not refused: %', t;
  end if;

  -- A thread id from another widget starts a new thread on this one.
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f9', v_thread, '10.0.0.2');
  if (t->>'new_thread')::boolean is not true or (t->>'thread_id')::uuid = v_thread then
    raise exception 'FAIL: a foreign thread id was reused: %', t;
  end if;
end $$;

-- ── 9. New threads per visitor IP per day per widget ──────────────────────
do $$
declare
  t jsonb;
  i int;
begin
  for i in 1..10 loop
    t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f3', null, '10.0.0.3');
    if (t->>'ok')::boolean is not true then
      raise exception 'FAIL: new thread % of 10 was refused: %', i, t;
    end if;
  end loop;
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f3', null, '10.0.0.3');
  if (t->>'ok')::boolean or t->>'mode' <> 'thread_limit' then
    raise exception 'FAIL: the eleventh new thread from one IP was allowed: %', t;
  end if;
  -- Another widget has its own limit for the same IP.
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f9', null, '10.0.0.3');
  if (t->>'ok')::boolean is not true then
    raise exception 'FAIL: the IP limit leaked to another widget: %', t;
  end if;
end $$;

-- ── 10. lead_form at the cap; a conversation under way can finish ─────────
do $$
declare
  t jsonb;
  v_thread uuid;
  i int;
begin
  -- test_one allows one conversation: the first thread takes it.
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f5', null, '10.0.0.4');
  if (t->>'ok')::boolean is not true then
    raise exception 'FAIL: the first conversation was refused: %', t;
  end if;
  v_thread := (t->>'thread_id')::uuid;
  perform public.record_usage('d0000000-0000-4000-8000-0000000000f5', 'b0000000-0000-4000-8000-0000000000f5',
                              'conversation', 1, t->>'conversation_key');

  -- The conversation under way finishes its 10 turns.
  for i in 2..10 loop
    t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f5', v_thread, '10.0.0.4');
    if (t->>'ok')::boolean is not true then
      raise exception 'FAIL: turn % of a conversation under way was refused: %', i, t;
    end if;
  end loop;
  -- Turn 11 would be a new billable conversation: refused.
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f5', v_thread, '10.0.0.4');
  if (t->>'ok')::boolean or t->>'mode' <> 'lead_form' then
    raise exception 'FAIL: turn 11 past the cap was not refused: %', t;
  end if;
  -- A new visitor gets the lead form too.
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f5', null, '10.0.0.5');
  if (t->>'ok')::boolean or t->>'mode' <> 'lead_form' then
    raise exception 'FAIL: a new visitor past the cap was not refused: %', t;
  end if;

  -- Credit lifts the cap.
  insert into public.usage_credits (account_id, metric, quantity_total, quantity_remaining, source, expires_at)
  values ('d0000000-0000-4000-8000-0000000000f5', 'conversation', 1, 1, 'pack', now() + interval '1 year');
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f5', null, '10.0.0.5');
  if (t->>'ok')::boolean is not true then
    raise exception 'FAIL: credit did not lift the cap: %', t;
  end if;

  -- A suspended account has no allowance.
  t := public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f4', null, '10.0.0.6');
  if (t->>'ok')::boolean or t->>'mode' <> 'lead_form' then
    raise exception 'FAIL: a suspended account was served: %', t;
  end if;
end $$;

-- ── 11. Missing settings and a plan-less active account fail loudly ───────
do $$
begin
  begin
    perform public.get_usage_state('d0000000-0000-4000-8000-0000000000f6');
    raise exception 'FAIL: an active account without a plan was served';
  exception when sqlstate '22023' then null;
  end;

  delete from public.platform_settings where key = 'preview_conversations';
  begin
    perform public.get_usage_state('d0000000-0000-4000-8000-0000000000f2');
    raise exception 'FAIL: a missing preview setting did not raise';
  exception when sqlstate 'P0002' then null;
  end;

  delete from public.platform_settings where key = 'widget_thread_turn_cap';
  begin
    perform public.widget_begin_turn('b0000000-0000-4000-8000-0000000000f3', null, '10.0.0.7');
    raise exception 'FAIL: a missing turn cap setting did not raise';
  exception when sqlstate 'P0002' then null;
  end;
end $$;

reset role;
rollback;

select 'usage caps tests passed' as result;
