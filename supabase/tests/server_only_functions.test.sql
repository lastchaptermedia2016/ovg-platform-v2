-- Server-only and SECURITY DEFINER functions: who may run them.
--
-- Privileges are read from the catalog, never by calling the function: on
-- Supabase's Postgres 17 image, catching "permission denied for function" in
-- a PL/pgSQL exception block kills the database server (signal 11).

-- 1. The server-only functions run for the service role and nobody else.
do $$
declare
  fn regprocedure;
  found int := 0;
begin
  for fn in
    select p.oid::regprocedure
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'update_tenant_config_with_greeting',
         'sync_reseller_branding',
         'reserve_booking_slot',
         'cleanup_expired_visitor_memories',
         'check_rate_limit',
         'record_widget_sighting'
       )
  loop
    found := found + 1;
    if has_function_privilege('anon', fn, 'execute') then
      raise exception 'FAIL: signed-out visitors can run %', fn;
    end if;
    if has_function_privilege('authenticated', fn, 'execute') then
      raise exception 'FAIL: any signed-in user can run %', fn;
    end if;
    if not has_function_privilege('service_role', fn, 'execute') then
      raise exception 'FAIL: the server can no longer run %', fn;
    end if;
  end loop;
  if found <> 6 then
    raise exception 'FAIL: expected 6 server-only functions, found %', found;
  end if;
end $$;

-- 2. No SECURITY DEFINER function in public is open to signed-out visitors,
--    unless it is listed here on purpose. A definer function bypasses row
--    level security, so a new one must either check the caller itself and be
--    granted to authenticated only, or be server-only.
do $$
declare
  offenders text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by 1)
    into offenders
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prosecdef
     and p.prorettype <> 'trigger'::regtype
     and has_function_privilege('anon', p.oid, 'execute')
     and p.oid::regprocedure::text not in (
       -- The widget's public, read-only config for one client.
       'get_public_widget_config(text)'
     );
  if offenders is not null then
    raise exception 'FAIL: signed-out visitors can run these definer functions: %', offenders;
  end if;
end $$;

-- 3. Every SECURITY DEFINER function in public has a fixed search_path.
do $$
declare
  offenders text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by 1)
    into offenders
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prosecdef
     and not exists (
       select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'
     );
  if offenders is not null then
    raise exception 'FAIL: definer functions without a fixed search_path: %', offenders;
  end if;
end $$;

-- 4. The two recreated functions work for the server.
begin;

insert into public.resellers (id, tenant_id, name, email, slug) values
  ('a0000000-0000-4000-8000-0000000000f1', 'sof-reseller', 'SOF Reseller', 'r@sof.test', 'sof-reseller');
insert into public.tenants (id, tenant_id, name, email, reseller_id, widget_config) values
  ('b0000000-0000-4000-8000-0000000000f1', 'sof-client', 'SOF Client', 'c@sof.test',
   'a0000000-0000-4000-8000-0000000000f1', '{"keep": "me"}');
insert into public.booking_slots (id, tenant_id, start_time, end_time) values
  ('c0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-0000000000f1',
   now() + interval '1 day', now() + interval '1 day 1 hour');

set local role service_role;

do $$
declare
  r record;
  cfg jsonb;
begin
  select * into r from public.update_tenant_config_with_greeting(
    'b0000000-0000-4000-8000-0000000000f1',
    '{"theme": "dark"}',
    '{"initial_greeting": "Hello"}');
  if not r.success then
    raise exception 'FAIL: greeting save did not succeed: %', r.message;
  end if;
  if r.name <> 'SOF Client' then
    raise exception 'FAIL: greeting save returned the wrong tenant name: %', r.name;
  end if;

  select * into r from public.reserve_booking_slot(
    'b0000000-0000-4000-8000-0000000000f1',
    'c0000000-0000-4000-8000-0000000000f1', 'Sam', '27820000000');
  if not r.success then
    raise exception 'FAIL: booking did not succeed: %', r.message;
  end if;

  -- A second booking of the same slot is refused, not double-booked.
  select * into r from public.reserve_booking_slot(
    'b0000000-0000-4000-8000-0000000000f1',
    'c0000000-0000-4000-8000-0000000000f1', 'Lee', '27820000001');
  if r.success then
    raise exception 'FAIL: the same slot was booked twice';
  end if;
end $$;

reset role;

do $$
declare
  cfg jsonb;
begin
  select widget_config into cfg from public.tenants where id = 'b0000000-0000-4000-8000-0000000000f1';
  if cfg ->> 'keep' <> 'me' or cfg ->> 'theme' <> 'dark'
     or cfg -> 'ai_settings' ->> 'initial_greeting' <> 'Hello' then
    raise exception 'FAIL: greeting save wrote the wrong config: %', cfg;
  end if;
  if (select status from public.booking_slots where id = 'c0000000-0000-4000-8000-0000000000f1') <> 'RESERVED' then
    raise exception 'FAIL: the booked slot is not marked reserved';
  end if;
end $$;

rollback;

select 'server-only function checks passed' as result;

-- Widget sightings are read and written by the server alone.
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.widget_sightings'::regclass) then
    raise exception 'FAIL: widget_sightings has row-level security off';
  end if;
  if has_table_privilege('anon', 'public.widget_sightings', 'select')
     or has_table_privilege('authenticated', 'public.widget_sightings', 'select') then
    raise exception 'FAIL: widget_sightings is readable outside the server';
  end if;
end $$;
