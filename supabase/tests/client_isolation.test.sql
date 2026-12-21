-- ============================================================================
-- Client data isolation tests (self-serve plan, phase 2)
-- ============================================================================
-- Run against a database with every migration applied:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/client_isolation.test.sql
-- Everything runs in one transaction that is rolled back, so it leaves no data.
-- A failed check raises an exception and psql exits with an error.
-- ============================================================================

begin;

-- ── Fixtures (as the database owner) ──────────────────────────────────────
-- Two clients with their own direct accounts under the same reseller (the
-- case that leaked before), one managed client under another reseller, and a
-- staff user of the first reseller.

insert into public.resellers (id, tenant_id, name, email, slug) values
  ('a0000000-0000-4000-8000-000000000001', 'iso-reseller-one', 'Iso Reseller One', 'one@iso.test', 'iso-reseller-one'),
  ('a0000000-0000-4000-8000-000000000002', 'iso-reseller-two', 'Iso Reseller Two', 'two@iso.test', 'iso-reseller-two');

insert into public.billing_accounts (id, kind, name, billing_email, status) values
  ('d0000000-0000-4000-8000-000000000001', 'direct', 'Client A', 'a@iso.test', 'active'),
  ('d0000000-0000-4000-8000-000000000002', 'direct', 'Client B', 'b@iso.test', 'active');

insert into public.tenants (id, tenant_id, name, email, reseller_id, billing_account_id) values
  ('b0000000-0000-4000-8000-000000000001', 'iso-client-a', 'Client A', 'a@iso.test',
   'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000002', 'iso-client-b', 'Client B', 'b@iso.test',
   'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002');

-- No billing account given: the tenant gets a managed one automatically.
insert into public.tenants (id, tenant_id, name, email, reseller_id) values
  ('b0000000-0000-4000-8000-000000000003', 'iso-client-c', 'Client C', 'c@iso.test',
   'a0000000-0000-4000-8000-000000000002');

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('c0000000-0000-4000-8000-000000000001', 'staff@iso.test', now(), '{"provider":"email"}'),
  ('c0000000-0000-4000-8000-000000000002', 'usera@iso.test', now(), '{"provider":"email"}'),
  ('c0000000-0000-4000-8000-000000000003', 'userb@iso.test', now(), '{"provider":"email"}');

insert into public.user_resellers (user_id, reseller_id, role) values
  ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'admin');

insert into public.account_members (account_id, user_id, role) values
  ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'owner'),
  ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003', 'owner');

insert into public.chat_messages (tenant_id, sender_id, message) values
  ('b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'iso message a'),
  ('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003', 'iso message b');

insert into public.tenant_knowledge (tenant_id, title, content) values
  ('b0000000-0000-4000-8000-000000000001', 'iso a', 'knowledge a'),
  ('b0000000-0000-4000-8000-000000000002', 'iso b', 'knowledge b');

insert into public.client_memories (tenant_id, client_id, memory_key, memory_value) values
  ('b0000000-0000-4000-8000-000000000001', gen_random_uuid(), 'iso', 'memory a'),
  ('b0000000-0000-4000-8000-000000000002', gen_random_uuid(), 'iso', 'memory b');

insert into public.tenant_appointments (tenant_id, start_time, end_time, client_name) values
  ('b0000000-0000-4000-8000-000000000001', now(), now() + interval '1 hour', 'visitor a'),
  ('b0000000-0000-4000-8000-000000000002', now(), now() + interval '1 hour', 'visitor b');

do $$
begin
  if (select billing_account_id from public.tenants where id = 'b0000000-0000-4000-8000-000000000003') is null then
    raise exception 'FAIL: a new tenant without an account should get a managed billing account';
  end if;
  if (select status from public.billing_accounts ba join public.tenants t on t.billing_account_id = ba.id
       where t.id = 'b0000000-0000-4000-8000-000000000003') <> 'managed' then
    raise exception 'FAIL: the automatic billing account should be managed';
  end if;
end $$;

-- ── Client A sees only Client A ─────────────────────────────────────────

select set_config('request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  n int;
  r record;
begin
  select count(*) into n from public.tenants where tenant_id like 'iso-%';
  if n <> 1 or not exists (select 1 from public.tenants where id = 'b0000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL: client A should see only its own tenant, saw %', n;
  end if;

  select count(*) into n from public.chat_messages where message like 'iso message %';
  if n <> 1 or exists (select 1 from public.chat_messages where message = 'iso message b') then
    raise exception 'FAIL: client A should see only its own chat messages, saw %', n;
  end if;

  select count(*) into n from public.tenant_knowledge where title like 'iso %';
  if n <> 1 or exists (select 1 from public.tenant_knowledge where title = 'iso b') then
    raise exception 'FAIL: client A should see only its own knowledge, saw %', n;
  end if;

  select count(*) into n from public.client_memories where memory_key = 'iso';
  if n <> 1 or exists (select 1 from public.client_memories where memory_value = 'memory b') then
    raise exception 'FAIL: client A should see only its own client memories, saw %', n;
  end if;

  begin
    select count(*) into n from public.tenant_appointments where client_name like 'visitor %';
  exception when insufficient_privilege then
    n := 0;
  end;
  if n <> 0 then
    raise exception 'FAIL: appointments are server-only, client A saw %', n;
  end if;

  select count(*) into n from public.billing_accounts where name like 'Client %';
  if n <> 1 or not exists (select 1 from public.billing_accounts where id = 'd0000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL: client A should see only its own billing account, saw %', n;
  end if;

  select count(*) into n from public.resellers where tenant_id like 'iso-reseller-%';
  if n <> 1 or not exists (select 1 from public.resellers where id = 'a0000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL: client A should see only its own reseller, saw %', n;
  end if;

  if public.can_access_tenant('b0000000-0000-4000-8000-000000000002') then
    raise exception 'FAIL: can_access_tenant should refuse client B for client A';
  end if;

  select * into r from public.resolve_client_tenant();
  if r.tenant_id is distinct from 'b0000000-0000-4000-8000-000000000001'::uuid or r.access <> 'member'
     or r.reseller_slug is distinct from 'iso-reseller-one' then
    raise exception 'FAIL: client A should open its own tenant, got % % %', r.tenant_id, r.access, r.reseller_slug;
  end if;
end $$;

-- Writes client A may not make. Each check is its own statement, so a failure
-- (or a database crash) points at the exact line that caused it.
do $$
declare
  n int;
begin
  update public.tenants set widget_config = '{"iso":true}'::jsonb where id = 'b0000000-0000-4000-8000-000000000002';
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'FAIL: client A updated client B';
  end if;
end $$;

do $$
declare
  n int;
begin
  update public.tenants set widget_config = '{"iso":true}'::jsonb where id = 'b0000000-0000-4000-8000-000000000001';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'FAIL: client A should be able to update its own widget settings';
  end if;
end $$;

do $$
begin
  update public.tenants set plan_tier = 'enterprise' where id = 'b0000000-0000-4000-8000-000000000001';
  raise exception 'FAIL: client A changed its own plan';
exception when insufficient_privilege then null;
end $$;

do $$
begin
  update public.tenants set reseller_id = 'a0000000-0000-4000-8000-000000000002' where id = 'b0000000-0000-4000-8000-000000000001';
  raise exception 'FAIL: client A moved its tenant to another reseller';
exception when insufficient_privilege then null;
end $$;

do $$
begin
  insert into public.user_resellers (user_id, reseller_id, role)
  values ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'admin');
  raise exception 'FAIL: client A made itself reseller staff';
exception when insufficient_privilege then null;
end $$;

do $$
begin
  insert into public.account_members (account_id, user_id, role)
  values ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 'owner');
  raise exception 'FAIL: client A joined client B''s account';
exception when insufficient_privilege then null;
end $$;

do $$
begin
  insert into public.chat_messages (tenant_id, sender_id, message)
  values ('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 'iso intruder');
  raise exception 'FAIL: client A wrote into client B''s chat';
exception when insufficient_privilege then null;
end $$;

do $$
begin
  insert into public.tenant_knowledge (tenant_id, title, content)
  values ('b0000000-0000-4000-8000-000000000002', 'iso intruder', 'x');
  raise exception 'FAIL: client A wrote into client B''s knowledge';
exception when insufficient_privilege then null;
end $$;

do $$
begin
  perform provider_customer_id from public.billing_accounts;
  raise exception 'FAIL: payment provider fields are readable from the browser';
exception when insufficient_privilege then null;
end $$;

do $$
begin
  perform public.set_active_tenant('b0000000-0000-4000-8000-000000000002');
  raise exception 'FAIL: client A switched to client B';
exception when insufficient_privilege then null;
end $$;

-- The server-only access check must not be callable from the browser. This is
-- read from the privilege catalog, not by calling the function: on Supabase's
-- Postgres 17 image, catching the "permission denied for function" error in a
-- PL/pgSQL exception block kills the database server (signal 11).
do $$
begin
  if has_function_privilege('authenticated', 'public.user_can_access_tenant(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.user_can_access_tenant(uuid, uuid)', 'execute') then
    raise exception 'FAIL: the server-only access check is callable from the browser';
  end if;
end $$;

reset role;

-- ── Reseller staff still see every client of their reseller ──────────────

select set_config('request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  n int;
  r record;
begin
  select count(*) into n from public.tenants where tenant_id like 'iso-client-%';
  if n <> 2 or exists (select 1 from public.tenants where id = 'b0000000-0000-4000-8000-000000000003') then
    raise exception 'FAIL: staff should see both clients of their reseller and not the other reseller''s, saw %', n;
  end if;

  select count(*) into n from public.chat_messages where message like 'iso message %';
  if n <> 2 then
    raise exception 'FAIL: staff should see both clients'' chat messages, saw %', n;
  end if;

  select count(*) into n from public.tenant_knowledge where title like 'iso %';
  if n <> 2 then
    raise exception 'FAIL: staff should see both clients'' knowledge, saw %', n;
  end if;

  update public.tenants set plan_tier = 'pro' where id = 'b0000000-0000-4000-8000-000000000001';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'FAIL: staff should be able to change a client''s plan';
  end if;

  begin
    update public.tenants set reseller_id = 'a0000000-0000-4000-8000-000000000002' where id = 'b0000000-0000-4000-8000-000000000001';
    raise exception 'FAIL: staff moved a client to a reseller they do not staff';
  exception when insufficient_privilege then null;
  end;

  perform public.set_active_tenant('b0000000-0000-4000-8000-000000000002');
  select * into r from public.resolve_client_tenant();
  if r.tenant_id is distinct from 'b0000000-0000-4000-8000-000000000002'::uuid or r.access <> 'staff' then
    raise exception 'FAIL: staff should open the client they picked, got % %', r.tenant_id, r.access;
  end if;
end $$;

reset role;

-- ── Signed-out visitors see nothing ──────────────────────────────────────

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

do $$
declare
  n int;
begin
  begin
    select count(*) into n from public.tenants where tenant_id like 'iso-%';
  exception when insufficient_privilege then
    n := 0;
  end;
  if n <> 0 then
    raise exception 'FAIL: a signed-out visitor saw % tenants', n;
  end if;

  begin
    select count(*) into n from public.chat_messages where message like 'iso message %';
  exception when insufficient_privilege then
    n := 0;
  end;
  if n <> 0 then
    raise exception 'FAIL: a signed-out visitor saw % chat messages', n;
  end if;
end $$;

reset role;
select set_config('request.jwt.claims', '', true);

-- ── Linking a login to its tenant ─────────────────────────────────────────

do $$
declare
  n int;
begin
  -- Email sign-up, not confirmed yet: nothing is linked.
  insert into auth.users (id, email, raw_app_meta_data)
  values ('c0000000-0000-4000-8000-000000000004', 'B@iso.test', '{"provider":"email"}');
  select count(*) into n from public.account_members where user_id = 'c0000000-0000-4000-8000-000000000004';
  if n <> 0 then
    raise exception 'FAIL: an unconfirmed sign-up was linked';
  end if;

  -- Confirmed: linked once, as owner of client B's account.
  update auth.users set email_confirmed_at = now() where id = 'c0000000-0000-4000-8000-000000000004';
  select count(*) into n from public.account_members
   where user_id = 'c0000000-0000-4000-8000-000000000004'
     and account_id = 'd0000000-0000-4000-8000-000000000002'
     and active_tenant_id = 'b0000000-0000-4000-8000-000000000002';
  if n <> 1 then
    raise exception 'FAIL: confirming the email should link the user once, found %', n;
  end if;

  -- Any later change links nothing more.
  update auth.users set email_confirmed_at = now() + interval '1 minute' where id = 'c0000000-0000-4000-8000-000000000004';
  select count(*) into n from public.account_members where user_id = 'c0000000-0000-4000-8000-000000000004';
  if n <> 1 then
    raise exception 'FAIL: the user was linked again, found %', n;
  end if;

  if exists (select 1 from public.user_resellers where user_id = 'c0000000-0000-4000-8000-000000000004') then
    raise exception 'FAIL: linking must never create a reseller staff row';
  end if;

  -- Google sign-in arrives already verified: linked on sign-up.
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
  values ('c0000000-0000-4000-8000-000000000005', 'c@iso.test', now(), '{"provider":"google"}');
  select count(*) into n from public.account_members am
    join public.tenants t on t.billing_account_id = am.account_id
   where am.user_id = 'c0000000-0000-4000-8000-000000000005'
     and t.id = 'b0000000-0000-4000-8000-000000000003';
  if n <> 1 then
    raise exception 'FAIL: a verified Google sign-up should be linked to its tenant, found %', n;
  end if;

  -- A tenant added later for a user who already has a confirmed login.
  insert into public.tenants (id, tenant_id, name, email, reseller_id) values
    ('b0000000-0000-4000-8000-000000000004', 'iso-client-d', 'Client D', 'usera@iso.test',
     'a0000000-0000-4000-8000-000000000001');
  select count(*) into n from public.account_members am
    join public.tenants t on t.billing_account_id = am.account_id
   where am.user_id = 'c0000000-0000-4000-8000-000000000002'
     and t.id = 'b0000000-0000-4000-8000-000000000004';
  if n <> 1 then
    raise exception 'FAIL: a new tenant should be linked to the existing login with its email, found %', n;
  end if;

  -- Only staff roles fit in user_resellers.
  begin
    insert into public.user_resellers (user_id, reseller_id, role)
    values ('c0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'client');
    raise exception 'FAIL: a client row was accepted in user_resellers';
  exception when check_violation then null;
  end;
end $$;

select 'client isolation tests passed' as result;

rollback;
