-- Undoes client branding that was copied onto reseller rows.
--
-- Until this release, every save of a client's widget by reseller staff also
-- pushed that client's colours and logo onto the reseller's own row
-- (dispatchUpdateStudioConfig -> sync_reseller_branding). The reseller row is
-- the reseller's own brand: the client console's "Powered by" credit, the
-- self-serve sign-up pages of the direct reseller, emails, and the starting
-- look of a new client. So the last client saved became everyone's brand
-- (the direct reseller showed the Levers and Locks logo and gold on the
-- sign-up page). The app no longer does this; this clears what it left.
--
-- A row is repaired only when its logo is a client's uploaded logo, which is
-- stored at brand-logos/<client tenant id>/logo. Its logo and the colours and
-- branding written with it are cleared, so every surface falls back to the
-- platform brand (config/platform-brand.ts) until the reseller sets its own.
-- A website address kept in branding_colors is preserved. Re-runnable.

update public.resellers r
   set logo_url = null,
       branding = null,
       branding_colors = case
         when r.branding_colors ? 'websiteUrl'
           then jsonb_build_object('websiteUrl', r.branding_colors -> 'websiteUrl')
         else null
       end
 where exists (
   select 1
     from public.tenants t
    where t.reseller_id = r.id
      and (
        r.logo_url like '%/brand-logos/' || t.id::text || '/%'
        or r.branding ->> 'logoUrl' like '%/brand-logos/' || t.id::text || '/%'
      )
 );
