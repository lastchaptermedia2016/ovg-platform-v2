-- ============================================================================
-- Self-serve sign-up and onboarding tests (self-serve plan, phase 3)
-- ============================================================================
-- Run against a database with every migration applied:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/selfserve_signup.test.sql
-- Data changes run in a transaction that is rolled back.
--
-- Privileges are read from the catalog, never by calling a function as a role
-- that lacks them: on Supabase's Postgres 17 image, catching "permission denied
-- for function" in a PL/pgSQL exception block kills the database server.
-- ============================================================================

-- ── 1. Who may run the new functions ───────────────────────────────────────
do $$
begin
  if has_function_privilege('anon', 'public.create_account_with_widget(text, text, text)', 'execute') then
    raise exception 'FAIL: signed-out visitors can run create_account_with_widget';
  end if;
  if not has_function_privilege('authenticated', 'public.create_account_with_widget(text, text, text)', 'execute') then
    raise exception 'FAIL: signed-in users cannot run create_account_with_widget';
  end if;

  if has_function_privilege('anon', 'public.widget_is_live(text)', 'execute')
     or has_function_privilege('authenticated', 'public.widget_is_live(text)', 'execute') then
    raise exception 'FAIL: widget_is_live must be server only';
  end if;
  if not has_function_privilege('service_role', 'public.widget_is_live(text)', 'execute') then
    raise exception 'FAIL: the server cannot run widget_is_live';
  end if;

  if has_function_privilege('anon', 'public.hook_before_user_created(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'execute') then
    raise exception 'FAIL: hook_before_user_created must not be callable from the browser';
  end if;
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin')
     and not has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute') then
    raise exception 'FAIL: Supabase Auth cannot run hook_before_user_created';
  end if;

  if has_table_privilege('anon', 'public.blocked_email_domains', 'select')
     or has_table_privilege('authenticated', 'public.blocked_email_domains', 'select') then
    raise exception 'FAIL: blocked_email_domains must be server only';
  end if;
end $$;

begin;

-- ── Fixtures (as the database owner) ──────────────────────────────────────

insert into public.resellers (id, tenant_id, name, email, slug) values
  ('a0000000-0000-4000-8000-0000000000e1', 'ss-direct', 'SS Direct', 'direct@ss.test', 'ss-direct');

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('c0000000-0000-4000-8000-0000000000e1', 'owner@ss.test', now(), '{"provider":"email"}'),
  ('c0000000-0000-4000-8000-0000000000e2', 'abroad@ss.test', now(), '{"provider":"google"}'),
  ('c0000000-0000-4000-8000-0000000000e3', 'unconfirmed@ss.test', null, '{"provider":"email"}');

-- Start without the setting, whatever the database had.
delete from public.platform_settings where key = 'direct_reseller_id';

-- ── 2. Missing direct_reseller_id raises a clear error ─────────────────────
select set_config('request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
set local role authenticated;

do $$
begin
  perform public.create_account_with_widget('Acme Plumbing', 'acme.example.com', 'ZA');
  raise exception 'FAIL: onboarding worked without direct_reseller_id';
exception when sqlstate '55000' then
  if sqlerrm not like '%direct_reseller_id%' then
    raise exception 'FAIL: the missing-setting error does not name direct_reseller_id: %', sqlerrm;
  end if;
end $$;

reset role;
insert into public.platform_settings (key, value)
values ('direct_reseller_id', to_jsonb('a0000000-0000-4000-8000-0000000000e1'::text));

-- ── 3. Onboarding creates the account, membership and widget ──────────────
set local role authenticated;

create temp table first_call on commit drop as
  select * from public.create_account_with_widget(
    '  Acme Plumbing  ', 'HTTPS://www.Acme.example.com/contact?x=1', 'za');
grant select on first_call to public;

do $$
declare
  r record;
  ba record;
  t record;
begin
  select * into r from first_call;
  if not r.created then
    raise exception 'FAIL: the first call should create an account';
  end if;

  -- The new owner reads their own account and widget through RLS.
  select kind, status, currency, country_code, name into ba
    from public.billing_accounts where id = r.account_id;
  if ba.kind <> 'direct' or ba.status <> 'unpaid' or ba.currency <> 'ZAR'
     or ba.country_code <> 'ZA' or ba.name <> 'Acme Plumbing' then
    raise exception 'FAIL: wrong account: kind %, status %, currency %, country %, name %',
      ba.kind, ba.status, ba.currency, ba.country_code, ba.name;
  end if;

  select billing_account_id, reseller_id, allowed_domains, website_url, widget_config into t
    from public.tenants where id = r.tenant_id;
  if t.billing_account_id <> r.account_id
     or t.reseller_id <> 'a0000000-0000-4000-8000-0000000000e1'
     or t.allowed_domains <> array['acme.example.com']
     or t.website_url <> 'https://acme.example.com'
     or t.widget_config #>> '{branding,brandName}' <> 'Acme Plumbing' then
    raise exception 'FAIL: wrong tenant: %', to_jsonb(t);
  end if;

  if (select tenant_id from public.resolve_client_tenant()) is distinct from r.tenant_id then
    raise exception 'FAIL: the client console does not open the new widget';
  end if;
end $$;

-- ── 4. Idempotent: a second call returns the same account unchanged ───────
do $$
declare
  r1 record;
  r2 record;
begin
  select * into r1 from first_call;
  select * into r2 from public.create_account_with_widget('Another Name', 'other.example.org', 'US');
  if r2.created or r2.account_id <> r1.account_id or r2.tenant_id <> r1.tenant_id then
    raise exception 'FAIL: the second call did not return the first account: %', to_jsonb(r2);
  end if;
  if (select name from public.billing_accounts where id = r1.account_id) <> 'Acme Plumbing' then
    raise exception 'FAIL: the second call changed the account';
  end if;
end $$;

reset role;

do $$
begin
  if (select count(*) from public.billing_accounts
       where owner_user_id = 'c0000000-0000-4000-8000-0000000000e1' and kind = 'direct') <> 1 then
    raise exception 'FAIL: onboarding twice made more than one account';
  end if;
  if (select count(*) from public.account_members
       where user_id = 'c0000000-0000-4000-8000-0000000000e1') <> 1 then
    raise exception 'FAIL: onboarding twice made more than one membership';
  end if;
end $$;

-- ── 5. A customer abroad pays in dollars; same business name gets its own slug
select set_config('request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-0000000000e2","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  r record;
begin
  select * into r from public.create_account_with_widget('Acme Plumbing', 'acme-us.example.com', 'US');
  if (select currency from public.billing_accounts where id = r.account_id) <> 'USD' then
    raise exception 'FAIL: a customer outside South Africa should be billed in USD';
  end if;
end $$;

reset role;

do $$
begin
  if (select count(distinct slug) from public.tenants where name = 'Acme Plumbing') <> 2 then
    raise exception 'FAIL: two clients with the same name should get different slugs';
  end if;
end $$;

-- ── 6. Bad input and unconfirmed email are refused ────────────────────────
select set_config('request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-0000000000e3","role":"authenticated"}', true);
set local role authenticated;

do $$
begin
  perform public.create_account_with_widget('Unconfirmed Co', 'unconfirmed.example.com', 'ZA');
  raise exception 'FAIL: an unconfirmed email could onboard';
exception when sqlstate '42501' then
  null;
end $$;

reset role;
update auth.users set email_confirmed_at = now() where id = 'c0000000-0000-4000-8000-0000000000e3';
set local role authenticated;

do $$
begin
  perform public.create_account_with_widget('Bad Site Co', 'not a website', 'ZA');
  raise exception 'FAIL: an invalid website address was accepted';
exception when sqlstate '22023' then
  null;
end $$;

do $$
begin
  perform public.create_account_with_widget('Bad Country Co', 'badcountry.example.com', 'South Africa');
  raise exception 'FAIL: an invalid country was accepted';
exception when sqlstate '22023' then
  null;
end $$;

-- ── 7. Signed out: refused ────────────────────────────────────────────────
reset role;
select set_config('request.jwt.claims', '', true);

do $$
begin
  perform public.create_account_with_widget('Nobody Co', 'nobody.example.com', 'ZA');
  raise exception 'FAIL: onboarding worked without a signed-in user';
exception when sqlstate '42501' then
  null;
end $$;

-- ── 8. Unpaid widgets are preview only ────────────────────────────────────
set local role service_role;

do $$
declare
  v_tenant uuid := (select tenant_id from first_call);
  v_tenant_text text := (select t.tenant_id from public.tenants t where t.id = (select tenant_id from first_call));
begin
  if public.widget_is_live(v_tenant::text) then
    raise exception 'FAIL: an unpaid widget is live by uuid';
  end if;
  if public.widget_is_live(v_tenant_text) then
    raise exception 'FAIL: an unpaid widget is live by tenant_id';
  end if;
  if public.widget_is_live('no-such-tenant') then
    raise exception 'FAIL: an unknown tenant is live';
  end if;
end $$;

reset role;
update public.billing_accounts set status = 'active'
 where id = (select account_id from first_call);
set local role service_role;

do $$
begin
  if not public.widget_is_live((select tenant_id from first_call)::text) then
    raise exception 'FAIL: an active widget is not live';
  end if;
end $$;

reset role;
update public.billing_accounts set status = 'suspended'
 where id = (select account_id from first_call);
set local role service_role;

do $$
begin
  if public.widget_is_live((select tenant_id from first_call)::text) then
    raise exception 'FAIL: a suspended widget is live';
  end if;
end $$;

reset role;

-- A reseller-created client (managed account) stays live.
insert into public.tenants (id, tenant_id, name, email, reseller_id) values
  ('b0000000-0000-4000-8000-0000000000e9', 'ss-managed', 'SS Managed', 'managed@ss.test',
   'a0000000-0000-4000-8000-0000000000e1');
set local role service_role;

do $$
begin
  if not public.widget_is_live('ss-managed') then
    raise exception 'FAIL: a reseller-managed widget should stay live';
  end if;
end $$;

reset role;

-- ── 9. Before User Created hook ───────────────────────────────────────────
-- Runs as supabase_auth_admin where that role exists, as Supabase Auth does.
delete from public.rate_limits where key like 'signup:ip:198.51.100.%';

do $$
declare
  v_res jsonb;
  i int;
begin
  -- A throwaway domain and its subdomains are refused.
  v_res := public.hook_before_user_created(
    '{"metadata":{"ip_address":"198.51.100.10"},"user":{"email":"Someone@Mailinator.com"}}');
  if (v_res #>> '{error,http_code}')::int is distinct from 403 then
    raise exception 'FAIL: a blocked email domain was allowed: %', v_res;
  end if;
  v_res := public.hook_before_user_created(
    '{"metadata":{"ip_address":"198.51.100.10"},"user":{"email":"someone@eu.mailinator.com"}}');
  if (v_res #>> '{error,http_code}')::int is distinct from 403 then
    raise exception 'FAIL: a subdomain of a blocked domain was allowed: %', v_res;
  end if;
  -- A look-alike that only ends in the same letters is allowed.
  v_res := public.hook_before_user_created(
    '{"metadata":{"ip_address":"198.51.100.11"},"user":{"email":"someone@notmailinator.com"}}');
  if v_res <> '{}'::jsonb then
    raise exception 'FAIL: notmailinator.com was refused: %', v_res;
  end if;

  -- Five sign-ups an hour from one IP; the sixth is refused.
  for i in 1..5 loop
    v_res := public.hook_before_user_created(
      jsonb_build_object('metadata', jsonb_build_object('ip_address', '198.51.100.20'),
                         'user', jsonb_build_object('email', 'user' || i || '@example.com')));
    if v_res <> '{}'::jsonb then
      raise exception 'FAIL: sign-up % from one IP was refused: %', i, v_res;
    end if;
  end loop;
  v_res := public.hook_before_user_created(
    '{"metadata":{"ip_address":"198.51.100.20"},"user":{"email":"user6@example.com"}}');
  if (v_res #>> '{error,http_code}')::int is distinct from 429 then
    raise exception 'FAIL: the sixth sign-up in an hour from one IP was allowed: %', v_res;
  end if;

  -- Another IP is not affected.
  v_res := public.hook_before_user_created(
    '{"metadata":{"ip_address":"198.51.100.21"},"user":{"email":"other@example.com"}}');
  if v_res <> '{}'::jsonb then
    raise exception 'FAIL: a different IP was refused: %', v_res;
  end if;
end $$;

rollback;

select 'self-serve sign-up tests passed' as result;
