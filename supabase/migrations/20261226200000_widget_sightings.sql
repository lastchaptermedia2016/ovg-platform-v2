-- Where each client's widget is actually running.
--
-- The client dashboard's setup checklist ticks "Put the code on your website"
-- and shows "Live on <site>" once a visitor's browser has loaded the widget
-- from a page on the client's site. Nothing recorded that before. The widget
-- page now passes the host of the page that embeds it (from the Referer
-- header) to record_widget_sighting, which keeps one row per tenant and host.
--
-- Server-only: the table has row-level security on and no policies, and the
-- function runs for the service role alone. The dashboard reads the rows
-- through its server route after its own tenant access check.

create table if not exists public.widget_sightings (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  host text not null check (host ~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$'),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (tenant_id, host)
);

alter table public.widget_sightings enable row level security;
revoke all on table public.widget_sightings from anon, authenticated;
grant select, insert, update, delete on table public.widget_sightings to service_role;

create index if not exists widget_sightings_tenant_last_seen_idx
  on public.widget_sightings (tenant_id, last_seen_at desc);

-- Records a widget load. p_tenant is what the widget URL carries: the tenant's
-- primary key or its public tenant_id, matched as get_public_widget_config
-- does. last_seen_at moves at most every 10 minutes, so busy sites cost one
-- write per 10 minutes, and a tenant keeps at most 20 hosts, so a forged
-- Referer cannot grow the table without bound.
create or replace function public.record_widget_sighting(p_tenant text, p_host text)
returns void
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_tenant uuid;
  v_host text := lower(trim(p_host));
begin
  if v_host is null or v_host !~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$' then
    return;
  end if;

  select t.id into v_tenant
    from public.tenants t
   where t.id::text = p_tenant or t.tenant_id::text = p_tenant
   limit 1;
  if v_tenant is null then
    return;
  end if;

  update public.widget_sightings
     set last_seen_at = now()
   where tenant_id = v_tenant
     and host = v_host
     and last_seen_at < now() - interval '10 minutes';
  if found then
    return;
  end if;

  if exists (select 1 from public.widget_sightings where tenant_id = v_tenant and host = v_host) then
    return;
  end if;

  if (select count(*) from public.widget_sightings where tenant_id = v_tenant) >= 20 then
    return;
  end if;

  insert into public.widget_sightings (tenant_id, host)
  values (v_tenant, v_host)
  on conflict (tenant_id, host) do nothing;
end;
$function$;

revoke all on function public.record_widget_sighting(text, text) from public, anon, authenticated;
grant execute on function public.record_widget_sighting(text, text) to service_role;
