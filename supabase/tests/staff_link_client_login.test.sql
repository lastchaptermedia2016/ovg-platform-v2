-- ============================================================================
-- Reseller staff link a client's login by hand
-- ============================================================================
-- Run against a database with every migration applied:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/staff_link_client_login.test.sql
-- Everything runs in one transaction that is rolled back, so it leaves no data.
-- ============================================================================

begin;

-- ── Fixtures ─────────────────────────────────────────────────────────────
insert into public.resellers (id, tenant_id, name, email, slug) values
  ('a1000000-0000-4000-8000-000000000001', 'lnk-reseller-one', 'Link Reseller One', 'one@lnk.test', 'lnk-reseller-one'),
  ('a1000000-0000-4000-8000-000000000002', 'lnk-reseller-two', 'Link Reseller Two', 'two@lnk.test', 'lnk-reseller-two');

insert into public.billing_accounts (id, kind, name, billing_email, status) values
  ('d1000000-0000-4000-8000-000000000001', 'direct', 'Direct client', 'direct@lnk.test', 'active');

-- Managed tenant (gets its billing account automatically).
insert into public.tenants (id, tenant_id, name, email, reseller_id) values
  ('b1000000-0000-4000-8000-000000000001', 'lnk-managed', 'Managed client', 'managed@lnk.test',
   'a1000000-0000-4000-8000-000000000001');
-- Tenant that pays directly.
insert into public.tenants (id, tenant_id, name, email, reseller_id, billing_account_id) values
  ('b1000000-0000-4000-8000-000000000002', 'lnk-direct', 'Direct client', 'direct@lnk.test',
   'a1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001');

-- Email sign-ups with Confirm email off arrive already confirmed, provider email.
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('c1000000-0000-4000-8000-000000000001', 'admin@lnk.test', now(), '{"provider":"email"}'),
  ('c1000000-0000-4000-8000-000000000002', 'viewer@lnk.test', now(), '{"provider":"email"}'),
  ('c1000000-0000-4000-8000-000000000003', 'other-admin@lnk.test', now(), '{"provider":"email"}'),
  ('c1000000-0000-4000-8000-000000000004', 'newclient@lnk.test', now(), '{"provider":"email"}'),
  ('c1000000-0000-4000-8000-000000000005', 'second@lnk.test', now(), '{"provider":"email"}');

insert into public.user_resellers (user_id, reseller_id, role) values
  ('c1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'admin'),
  ('c1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'viewer'),
  ('c1000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000002', 'admin');

do $$
begin
  if exists (select 1 from public.account_members where user_id = 'c1000000-0000-4000-8000-000000000004') then
    raise exception 'FAIL: an email sign-up should not be linked on its own';
  end if;
end $$;

-- ── Viewer: can list, cannot link ────────────────────────────────────────
select set_config('request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  n int;
begin
  select count(*) into n from public.list_client_logins('b1000000-0000-4000-8000-000000000001');
  if n <> 0 then
    raise exception 'FAIL: the managed client should have no logins yet, has %', n;
  end if;

  begin
    perform public.link_client_login('b1000000-0000-4000-8000-000000000001', 'newclient@lnk.test');
    raise exception 'FAIL: a viewer linked a login';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ── Admin of another reseller: no access ─────────────────────────────────
reset role;
select set_config('request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

do $$
begin
  begin
    perform public.list_client_logins('b1000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: another reseller listed this client''s logins';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.link_client_login('b1000000-0000-4000-8000-000000000001', 'newclient@lnk.test');
    raise exception 'FAIL: another reseller linked a login to this client';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ── The client login itself cannot link itself ───────────────────────────
reset role;
select set_config('request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

do $$
begin
  begin
    perform public.link_client_login('b1000000-0000-4000-8000-000000000001', 'newclient@lnk.test');
    raise exception 'FAIL: a client linked itself to a tenant';
  exception when insufficient_privilege then null;
  end;
  if public.can_access_tenant('b1000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL: the unlinked client can already reach the tenant';
  end if;
end $$;

-- ── Admin of the reseller links the login ────────────────────────────────
reset role;
select set_config('request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  v text;
  n int;
begin
  v := public.link_client_login('b1000000-0000-4000-8000-000000000001', '  NewClient@LNK.test ');
  if v <> 'linked' then
    raise exception 'FAIL: expected linked, got %', v;
  end if;

  v := public.link_client_login('b1000000-0000-4000-8000-000000000001', 'newclient@lnk.test');
  if v <> 'already_linked' then
    raise exception 'FAIL: expected already_linked, got %', v;
  end if;

  v := public.link_client_login('b1000000-0000-4000-8000-000000000001', 'second@lnk.test');
  if v <> 'linked' then
    raise exception 'FAIL: expected the second login to link, got %', v;
  end if;

  begin
    perform public.link_client_login('b1000000-0000-4000-8000-000000000001', 'nobody@lnk.test');
    raise exception 'FAIL: linked an email nobody signed up with';
  exception when no_data_found then null;
  end;

  begin
    perform public.link_client_login('b1000000-0000-4000-8000-000000000001', '   ');
    raise exception 'FAIL: linked an empty email';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.link_client_login('b1000000-0000-4000-8000-000000000002', 'newclient@lnk.test');
    v := 'not refused';
  exception when raise_exception then
    get stacked diagnostics v = pg_exception_hint;
  end;
  if v is distinct from 'direct_account' then
    raise exception 'FAIL: staff linked a login to a client that pays directly (%)', v;
  end if;

  select count(*) into n from public.list_client_logins('b1000000-0000-4000-8000-000000000001');
  if n <> 2 then
    raise exception 'FAIL: expected 2 linked logins, got %', n;
  end if;
  if (select role from public.list_client_logins('b1000000-0000-4000-8000-000000000001')
       where email = 'newclient@lnk.test') <> 'owner'
     or (select role from public.list_client_logins('b1000000-0000-4000-8000-000000000001')
       where email = 'second@lnk.test') <> 'member' then
    raise exception 'FAIL: the first login should be owner and the second member';
  end if;
end $$;

-- ── The linked client now reaches its tenant ─────────────────────────────
reset role;
select set_config('request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  r record;
begin
  if not public.can_access_tenant('b1000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL: the linked client cannot reach its tenant';
  end if;
  if public.can_access_tenant('b1000000-0000-4000-8000-000000000002') then
    raise exception 'FAIL: the linked client reaches another client';
  end if;
  select * into r from public.resolve_client_tenant();
  if r.tenant_id is distinct from 'b1000000-0000-4000-8000-000000000001'::uuid or r.access <> 'member' then
    raise exception 'FAIL: the linked client should open its tenant, got % %', r.tenant_id, r.access;
  end if;
end $$;

-- ── Viewer cannot remove, admin can ──────────────────────────────────────
reset role;
select set_config('request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

do $$
begin
  begin
    perform public.unlink_client_login('b1000000-0000-4000-8000-000000000001',
                                       'c1000000-0000-4000-8000-000000000004');
    raise exception 'FAIL: a viewer removed a login';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
select set_config('request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select public.unlink_client_login('b1000000-0000-4000-8000-000000000001',
                                  'c1000000-0000-4000-8000-000000000004');

reset role;
do $$
begin
  if (select owner_user_id from public.billing_accounts a
        join public.tenants t on t.billing_account_id = a.id
       where t.id = 'b1000000-0000-4000-8000-000000000001') is not null then
    raise exception 'FAIL: removing the owner login should clear the account owner';
  end if;
end $$;

select set_config('request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

do $$
begin
  if public.can_access_tenant('b1000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL: a removed login still reaches the tenant';
  end if;
end $$;

-- ── Signed-out callers cannot run these at all ───────────────────────────
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;

-- Read from the privilege catalog, not by calling the functions: on Supabase's
-- Postgres 17 image, catching "permission denied for function" in a PL/pgSQL
-- exception block kills the database server (signal 11).
do $$
begin
  if has_function_privilege('anon', 'public.link_client_login(uuid, text)', 'execute')
     or has_function_privilege('anon', 'public.unlink_client_login(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.list_client_logins(uuid)', 'execute') then
    raise exception 'FAIL: a signed-out caller can run the client login functions';
  end if;
  if has_function_privilege('authenticated', 'public.client_login_account_for_staff(uuid)', 'execute')
     or has_function_privilege('anon', 'public.client_login_account_for_staff(uuid)', 'execute') then
    raise exception 'FAIL: the staff account helper is callable from the browser';
  end if;
end $$;

reset role;
rollback;

select 'staff link client login tests passed';
