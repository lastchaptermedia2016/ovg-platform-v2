-- Soft gold panel borders for the Night studio theme.
--
-- 1. sync_reseller_branding (the reseller console's Branding save) rebuilt
--    branding_colors from scratch with only primary and secondary, so any
--    other key in it was lost on every save. It now merges primary and
--    secondary into the existing object, so the panel border colour below
--    (and any later key) survives a Branding save. Nothing else changes, and
--    it stays server-only (service role).
--
-- 2. The theme tints the glass panels' hairline with the reseller's panel
--    border colour (branding_colors.border, then branding.border). Resellers
--    without one keep the neutral white line. The direct reseller, the
--    platform's own row, gets the platform's soft gold from
--    src/config/platform-brand.ts, so direct clients' consoles match the
--    self-serve and login pages. Only fills a missing colour.

create or replace function public.sync_reseller_branding(p_tenant_id text, p_branding_bag jsonb, p_expected_version integer)
 returns table(success boolean, new_version integer, conflict_diff jsonb)
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_current_branding jsonb;
begin
  select branding
  into v_current_branding
  from public.resellers
  where tenant_id::text = p_tenant_id
  for update;

  if v_current_branding is null then
    return query select
      false::boolean,
      0::integer,
      jsonb_build_object(
        'message', 'Reseller not found for the given tenant_id'
      );
    return;
  end if;

  update public.resellers
  set
    branding        = p_branding_bag,
    branding_colors = coalesce(branding_colors, '{}'::jsonb) || jsonb_build_object(
      'primary',   p_branding_bag->>'primaryColor',
      'secondary', p_branding_bag->>'accentColor'
    ),
    logo_url        = p_branding_bag->>'logoUrl'
  where tenant_id::text = p_tenant_id;

  return query select
    true::boolean,
    1::integer,
    null::jsonb;
end;
$function$;

revoke all on function public.sync_reseller_branding(text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.sync_reseller_branding(text, jsonb, integer) to service_role;

update public.resellers r
set branding_colors = coalesce(r.branding_colors, '{}'::jsonb) || jsonb_build_object('border', '#d4af37')
where r.id::text = (
    select s.value #>> '{}'
    from public.platform_settings s
    where s.key = 'direct_reseller_id'
  )
  and coalesce(nullif(trim(r.branding_colors ->> 'border'), ''), nullif(trim(r.branding ->> 'border'), '')) is null;
