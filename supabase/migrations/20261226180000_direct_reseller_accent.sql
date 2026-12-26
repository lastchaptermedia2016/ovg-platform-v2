-- The client console now takes its accent from the client's reseller
-- (branding_colors.primary, then branding.primary). The direct reseller, the
-- platform's own row, had no colour, so direct clients would see the neutral
-- theme. Give it the platform accent from src/config/platform-brand.ts, the
-- same colour the self-serve pages already fall back to.
--
-- Only fills a missing colour: a colour set in the reseller console stays.
update public.resellers r
set branding_colors = coalesce(r.branding_colors, '{}'::jsonb) || jsonb_build_object('primary', '#e8032c')
where r.id::text = (
    select s.value #>> '{}'
    from public.platform_settings s
    where s.key = 'direct_reseller_id'
  )
  and coalesce(nullif(trim(r.branding_colors ->> 'primary'), ''), nullif(trim(r.branding ->> 'primary'), '')) is null;
