-- =============================================================================
-- Visitor memory cleanup: create the function the daily job calls
-- =============================================================================
-- The privacy policy promises that the notes the assistant keeps about a
-- visitor are deleted once that visitor has not been back for 12 months. The
-- daily job /api/cron/cleanup-memories calls this function to do it.
--
-- Migration 20260720000002 defined it, but the live database never got it
-- (see the drift note in 20261223000000_server_only_functions.sql), so this
-- forward migration creates it wherever it is missing and leaves an existing
-- copy in the same end state.
--
-- It refuses a window shorter than 30 days, so a wrong argument can never
-- wipe every visitor's notes at once. Only service_role may execute it.
-- =============================================================================

create or replace function public.cleanup_expired_visitor_memories(
  p_retention_days integer default 365
)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  if p_retention_days is null or p_retention_days < 30 then
    raise exception 'retention window must be at least 30 days, got %', p_retention_days
      using errcode = '22023';
  end if;

  delete from public.visitor_memories
   where last_seen_at < now() - make_interval(days => p_retention_days);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.cleanup_expired_visitor_memories(integer) is
  'Deletes visitor_memories rows not seen within the retention window (at least 30 days). Returns the number of rows deleted. Server only.';

revoke execute on function public.cleanup_expired_visitor_memories(integer) from public, anon, authenticated;
grant execute on function public.cleanup_expired_visitor_memories(integer) to service_role;
