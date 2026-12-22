-- =============================================================================
-- Server-only database functions
-- =============================================================================
-- Supabase grants EXECUTE on every new function in the public schema to anon
-- and authenticated, so each one is callable through the REST API with the
-- public anon key. The five functions below are SECURITY DEFINER (they run as
-- their owner and bypass row level security) and none of them checks who is
-- calling:
--
--   update_tenant_config_with_greeting  rewrites any client's widget_config
--   sync_reseller_branding              rewrites any reseller's branding
--   reserve_booking_slot                books into any client's slots
--   cleanup_expired_visitor_memories    deletes visitor memories (any window)
--   check_rate_limit                    writes any rate limit bucket
--
-- Their only callers are server routes and server code that check access
-- first and call them with the service role. This migration makes the
-- database agree: only service_role may execute them. It also pins each
-- one's search_path, so a definer function never resolves names through a
-- schema a caller controls.
--
-- Two of them also never worked: their RETURNS TABLE column names (name,
-- status) clash with table columns of the same name, so every call stopped at
-- "column reference is ambiguous". Both swallow errors and return
-- success = false, so the greeting save in the branding studio reported
-- success without saving. They are recreated below with the same arguments,
-- the clash resolved, and table names qualified.
--
-- Grants: functions are matched by name, not by argument list, so this also
-- covers an overload whose arguments differ from the migration that created
-- it, and a function that does not exist in a database is skipped.
--
-- The live database has drifted from these migrations: it has no booking
-- schema (012) and no cleanup_expired_visitor_memories, and some functions
-- differ from their migrations. So this migration only touches what exists:
-- reserve_booking_slot is recreated only where the booking tables exist, and
-- update_tenant_config_with_greeting is dropped and recreated so a different
-- return type on an older copy can't stop it.
-- =============================================================================


drop function if exists public.update_tenant_config_with_greeting(uuid, jsonb, jsonb, timestamptz);

create function public.update_tenant_config_with_greeting(
  p_tenant_id uuid,
  p_config_patch jsonb,
  p_ai_settings jsonb default '{}',
  p_updated_at timestamptz default now()
)
returns table (
  id uuid,
  name text,
  success boolean,
  message text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_tenant_name text;
  v_old_config jsonb;
  v_new_config jsonb;
begin
  -- Lock the tenant row so concurrent saves can't interleave.
  select t.name, t.widget_config
    into v_tenant_name, v_old_config
    from public.tenants t
   where t.id = p_tenant_id
     for update;

  if not found then
    return query select null::uuid, null::text, false, 'Tenant not found'::text;
    return;
  end if;

  v_new_config := coalesce(v_old_config, '{}'::jsonb) || p_config_patch;

  if p_ai_settings is not null and jsonb_typeof(p_ai_settings) <> 'null' then
    v_new_config := jsonb_set(v_new_config, '{ai_settings}', p_ai_settings);
  end if;

  update public.tenants t
     set widget_config = v_new_config,
         updated_at = p_updated_at
   where t.id = p_tenant_id;

  return query select p_tenant_id, v_tenant_name, true, 'Configuration updated successfully'::text;
exception
  when others then
    return query select null::uuid, null::text, false, ('Error: ' || sqlerrm)::text;
end;
$$;

-- Only where the booking schema exists (migration 012).
do $guard$
begin
  if to_regclass('public.booking_slots') is null
     or to_regclass('public.booking_appointments') is null then
    raise notice 'booking tables not found: reserve_booking_slot left as it is';
    return;
  end if;

  drop function if exists public.reserve_booking_slot(uuid, uuid, text, text);

  execute $create$
create function public.reserve_booking_slot(
  p_tenant_id uuid,
  p_slot_id uuid,
  p_client_name text,
  p_client_phone text
)
returns table (
  success boolean,
  message text,
  appointment_id uuid,
  slot_id uuid,
  start_time timestamptz,
  end_time timestamptz,
  status text,
  reserved_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $body$
#variable_conflict use_column
declare
  v_appointment_id uuid;
  v_reserved_at timestamptz := now();
  v_slot public.booking_slots%rowtype;
begin
  select s.*
    into v_slot
    from public.booking_slots s
   where s.id = p_slot_id
     and s.tenant_id = p_tenant_id
     and s.status = 'AVAILABLE'
     for update;

  if not found then
    return query select false, 'Slot is unavailable or does not belong to the tenant'::text,
      null::uuid, p_slot_id, null::timestamptz, null::timestamptz, null::text, v_reserved_at;
    return;
  end if;

  if (v_slot.reserved_count + 1) > v_slot.capacity then
    return query select false, 'Slot capacity exhausted'::text,
      null::uuid, p_slot_id, v_slot.start_time, v_slot.end_time, v_slot.status, v_reserved_at;
    return;
  end if;

  v_appointment_id := gen_random_uuid();

  insert into public.booking_appointments (
    id, tenant_id, slot_id, client_name, client_phone, status, source, metadata, created_at, updated_at
  ) values (
    v_appointment_id, p_tenant_id, p_slot_id, p_client_name, p_client_phone,
    'RESERVED', 'BRIDGE', '{}'::jsonb, v_reserved_at, v_reserved_at
  );

  update public.booking_slots s
     set status = 'RESERVED',
         reserved_count = s.reserved_count + 1,
         updated_at = v_reserved_at
   where s.id = p_slot_id
     and s.tenant_id = p_tenant_id;

  return query select true, 'Reservation committed'::text,
    v_appointment_id, v_slot.id, v_slot.start_time, v_slot.end_time, 'RESERVED'::text, v_reserved_at;
exception
  when others then
    return query select false, sqlerrm::text,
      null::uuid, p_slot_id, null::timestamptz, null::timestamptz, null::text, v_reserved_at;
end;
$body$
  $create$;
end $guard$;

do $$
declare
  fn regprocedure;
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
         'check_rate_limit'
       )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
    execute format('alter function %s set search_path = public, pg_temp', fn);
  end loop;
end $$;
