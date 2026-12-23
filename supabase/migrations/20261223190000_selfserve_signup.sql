-- ============================================================================
-- Self-serve sign-up and onboarding (widget self-serve plan, phase 3)
-- ============================================================================
-- What this adds:
--   1. blocked_email_domains: throwaway email domains that may not sign up.
--   2. hook_before_user_created(event): the Supabase Auth "Before User
--      Created" hook. It refuses a sign-up from a blocked email domain and
--      more than signup_ip_hourly_limit sign-ups an hour from one IP address
--      (check_rate_limit, key signup:ip:<ip>). It runs inside Supabase Auth
--      for every way a user is created (email and password, Google), so the
--      limits cannot be skipped by calling the Auth API directly. Turn it on
--      in the dashboard: Authentication > Hooks > Before User Created >
--      Postgres function public.hook_before_user_created.
--   3. create_account_with_widget(name, domain, country): onboarding. Creates
--      the caller's direct billing account (status unpaid), their owner
--      membership and their first widget (a tenant) under the direct reseller
--      named in platform_settings.direct_reseller_id. Calling it again returns
--      the account it already made.
--   4. widget_is_live(tenant): whether a widget may load outside the console
--      preview. An unpaid, suspended or ended account's widget may not.
--   5. tenants.slug: a unique slug for every tenant. The slug trigger used to
--      copy the name, so two clients with the same business name could not
--      both be created; it now adds a short suffix when a slug is taken.
--
-- Re-runnable: every statement checks before it creates or replaces.
-- ============================================================================

-- ── 1. Blocked email domains ────────────────────────────────────────────────

create table if not exists public.blocked_email_domains (
  domain text primary key,
  created_at timestamptz not null default now(),
  constraint blocked_email_domains_domain_check
    check (domain = lower(btrim(domain)) and domain ~ '^[a-z0-9.-]+\.[a-z0-9-]+$')
);

alter table public.blocked_email_domains enable row level security;
revoke all on table public.blocked_email_domains from public, anon, authenticated;
grant all on table public.blocked_email_domains to service_role;

-- Well-known throwaway inbox services. Add more with a plain insert.
insert into public.blocked_email_domains (domain) values
  ('10minutemail.com'), ('20minutemail.com'), ('33mail.com'), ('anonbox.net'),
  ('burnermail.io'), ('discard.email'), ('dispostable.com'), ('dropmail.me'),
  ('emailondeck.com'), ('fakeinbox.com'), ('getairmail.com'), ('getnada.com'),
  ('guerrillamail.biz'), ('guerrillamail.com'), ('guerrillamail.de'),
  ('guerrillamail.info'), ('guerrillamail.net'), ('guerrillamail.org'),
  ('guerrillamailblock.com'), ('harakirimail.com'), ('incognitomail.org'),
  ('mail-temp.com'), ('mailcatch.com'), ('maildrop.cc'), ('mailinator.com'),
  ('mailinator.net'), ('mailnesia.com'), ('mailpoof.com'), ('mintemail.com'),
  ('mohmal.com'), ('moakt.com'), ('mytemp.email'), ('nada.email'),
  ('sharklasers.com'), ('spam4.me'), ('spamgourmet.com'), ('temp-mail.io'),
  ('temp-mail.org'), ('tempail.com'), ('tempinbox.com'), ('tempmail.dev'),
  ('tempmail.net'), ('tempmailo.com'), ('tempr.email'), ('throwawaymail.com'),
  ('trashmail.com'), ('trashmail.de'), ('trashmail.net'), ('yopmail.com'),
  ('yopmail.fr'), ('yopmail.net')
on conflict (domain) do nothing;

-- Sign-ups allowed per IP address per hour. Change it without a deploy:
--   update public.platform_settings set value = '10' where key = 'signup_ip_hourly_limit';
insert into public.platform_settings (key, value)
values ('signup_ip_hourly_limit', '5'::jsonb)
on conflict (key) do nothing;

-- ── 2. Before User Created hook ─────────────────────────────────────────────

create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_email  text := lower(btrim(coalesce(event #>> '{user,email}', '')));
  v_ip     text := btrim(coalesce(event #>> '{metadata,ip_address}', ''));
  v_domain text;
  v_limit  int;
  v_limit_value jsonb;
  v_exceeded boolean;
begin
  -- Blocked email domains. The domain and each parent domain are checked, so
  -- a block on mailinator.com also covers eu.mailinator.com.
  if position('@' in v_email) > 0 then
    v_domain := split_part(v_email, '@', 2);
    if exists (
      select 1
        from public.blocked_email_domains b
       where v_domain = b.domain
          or right(v_domain, length(b.domain) + 1) = '.' || b.domain
    ) then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 403,
        'message', 'Please sign up with a permanent email address.'));
    end if;
  end if;

  -- Sign-ups per IP address per hour.
  if v_ip <> '' then
    select value into v_limit_value
      from public.platform_settings
     where key = 'signup_ip_hourly_limit';

    v_limit := case
      when jsonb_typeof(v_limit_value) = 'number' then (v_limit_value #>> '{}')::numeric::int
      else 5
    end;

    select r.exceeded into v_exceeded
      from public.check_rate_limit('signup:ip:' || v_ip, v_limit, 3600) r;

    if v_exceeded then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 429,
        'message', 'Too many sign-ups from your network. Please try again in an hour.'));
    end if;
  end if;

  return '{}'::jsonb;
end;
$$;

revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
  end if;
end $$;

-- ── 3. Unique tenant slugs ──────────────────────────────────────────────────

alter table public.tenants add column if not exists slug text;
create unique index if not exists tenants_slug_idx on public.tenants (slug);

-- Keeps a slug that was given, otherwise makes one from the name. A taken slug
-- gets a short random suffix, so two clients can share a business name.
create or replace function public.generate_tenant_slug()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_base text;
  v_slug text;
  v_try  int := 0;
begin
  v_base := lower(coalesce(nullif(btrim(new.slug), ''), new.name, ''));
  v_base := btrim(regexp_replace(v_base, '[^a-z0-9]+', '-', 'g'), '-');
  v_base := btrim(left(v_base, 48), '-');
  if v_base = '' then
    v_base := 'client';
  end if;

  v_slug := v_base;
  while exists (select 1 from public.tenants t where t.slug = v_slug and t.id is distinct from new.id) loop
    v_try := v_try + 1;
    if v_try > 20 then
      raise exception 'Could not find a free slug for "%"', v_base;
    end if;
    v_slug := v_base || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 6);
  end loop;

  new.slug := v_slug;
  return new;
end;
$$;

revoke execute on function public.generate_tenant_slug() from public, anon, authenticated;

drop trigger if exists trg_generate_tenant_slug on public.tenants;
create trigger trg_generate_tenant_slug
  before insert on public.tenants
  for each row execute function public.generate_tenant_slug();

-- ── 4. Helpers ──────────────────────────────────────────────────────────────

-- A website address reduced to its host name: lower case, no scheme, path,
-- port, sign-in part or leading "www.". Returns null when it is not a valid
-- public host name.
create or replace function public.normalize_site_domain(p_input text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := lower(btrim(coalesce(p_input, '')));
begin
  v := regexp_replace(v, '^[a-z][a-z0-9+.-]*://', '');
  v := regexp_replace(v, '[/?#\\].*$', '');
  v := regexp_replace(v, '^.*@', '');
  v := regexp_replace(v, ':[0-9]*$', '');
  v := regexp_replace(v, '\.$', '');
  v := regexp_replace(v, '^www\.', '');
  if length(v) between 4 and 253
     and v ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$' then
    return v;
  end if;
  return null;
end;
$$;

revoke execute on function public.normalize_site_domain(text) from public, anon;
grant execute on function public.normalize_site_domain(text) to authenticated, service_role;

-- Account statuses whose widget runs on the customer's own site. unpaid is
-- console preview only; suspended and ended are off (see the plan's status
-- table). managed is a reseller-billed client.
create or replace function public.billing_status_is_live(p_status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_status in ('active', 'past_due', 'ending', 'managed'), false);
$$;

revoke execute on function public.billing_status_is_live(text) from public, anon;
grant execute on function public.billing_status_is_live(text) to authenticated, service_role;

-- ── 5. Widget live check ────────────────────────────────────────────────────

-- Whether the widget of a tenant (its uuid or its tenant_id text) may load
-- outside the console preview. A tenant without a billing account is a
-- reseller demo tenant and stays live. Server only: the widget page and the
-- embed loader call it with the service role.
create or replace function public.widget_is_live(p_tenant text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_has_account boolean;
  v_found boolean := false;
begin
  if p_tenant is null or btrim(p_tenant) = '' then
    return false;
  end if;

  select true, t.billing_account_id is not null, ba.status
    into v_found, v_has_account, v_status
    from public.tenants t
    left join public.billing_accounts ba on ba.id = t.billing_account_id
   where (p_tenant ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          and t.id = p_tenant::uuid)
      or t.tenant_id = p_tenant
   order by (t.tenant_id = p_tenant) desc
   limit 1;

  if not coalesce(v_found, false) then
    return false;
  end if;
  if not v_has_account then
    return true;
  end if;
  return public.billing_status_is_live(v_status);
end;
$$;

revoke execute on function public.widget_is_live(text) from public, anon, authenticated;
grant execute on function public.widget_is_live(text) to service_role;

-- ── 6. Onboarding: create the account and first widget ─────────────────────

create or replace function public.create_account_with_widget(
  p_name text,
  p_domain text,
  p_country text
)
returns table (account_id uuid, tenant_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_confirmed timestamptz;
  v_name text := btrim(coalesce(p_name, ''));
  v_domain text := public.normalize_site_domain(p_domain);
  v_country text := upper(btrim(coalesce(p_country, '')));
  v_setting jsonb;
  v_reseller_text text;
  v_reseller uuid;
  v_account uuid;
  v_tenant uuid;
begin
  if v_uid is null then
    raise exception 'Sign in to set up your account' using errcode = '42501';
  end if;

  -- One onboarding at a time per user, so a double submit cannot make two
  -- accounts.
  perform pg_advisory_xact_lock(hashtextextended('create_account_with_widget:' || v_uid::text, 0));

  -- Already onboarded: return the direct account the user owns, unchanged.
  select ba.id into v_account
    from public.billing_accounts ba
    join public.account_members am on am.account_id = ba.id
   where am.user_id = v_uid
     and am.role = 'owner'
     and ba.kind = 'direct'
   order by ba.created_at, ba.id
   limit 1;

  if v_account is not null then
    return query
      select v_account,
             (select t.id from public.tenants t
               where t.billing_account_id = v_account
               order by t.created_at nulls last, t.id
               limit 1),
             false;
    return;
  end if;

  select u.email, u.email_confirmed_at into v_email, v_confirmed
    from auth.users u
   where u.id = v_uid;
  if v_confirmed is null then
    raise exception 'Confirm your email address before setting up your account' using errcode = '42501';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 100 then
    raise exception 'Business name must be 2 to 100 characters' using errcode = '22023';
  end if;
  if v_domain is null then
    raise exception 'Enter a valid website address, like example.com' using errcode = '22023';
  end if;
  if v_country !~ '^[A-Z]{2}$' then
    raise exception 'Choose your country' using errcode = '22023';
  end if;

  select s.value into v_setting
    from public.platform_settings s
   where s.key = 'direct_reseller_id';
  v_reseller_text := case when jsonb_typeof(v_setting) = 'string' then btrim(v_setting #>> '{}') end;
  if v_reseller_text is null
     or v_reseller_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Self-serve sign-up is not set up: platform_settings.direct_reseller_id is missing'
      using errcode = '55000';
  end if;
  select r.id into v_reseller from public.resellers r where r.id = v_reseller_text::uuid;
  if v_reseller is null then
    raise exception 'Self-serve sign-up is not set up: platform_settings.direct_reseller_id names no reseller'
      using errcode = '55000';
  end if;

  insert into public.billing_accounts (kind, name, owner_user_id, billing_email, country_code, currency, status)
  values ('direct', v_name, v_uid, nullif(lower(btrim(v_email)), ''), v_country,
          case when v_country = 'ZA' then 'ZAR' else 'USD' end, 'unpaid')
  returning id into v_account;

  insert into public.account_members (account_id, user_id, role)
  values (v_account, v_uid, 'owner');

  insert into public.tenants (
    tenant_id, name, reseller_id, billing_account_id, email, website_url,
    allowed_domains, widget_config, is_active
  )
  values (
    gen_random_uuid()::text, v_name, v_reseller, v_account, nullif(lower(btrim(v_email)), ''),
    'https://' || v_domain, array[v_domain],
    jsonb_build_object('branding', jsonb_build_object('brandName', v_name)),
    true
  )
  returning id into v_tenant;

  update public.account_members
     set active_tenant_id = v_tenant
   where account_members.account_id = v_account
     and account_members.user_id = v_uid;

  return query select v_account, v_tenant, true;
end;
$$;

revoke execute on function public.create_account_with_widget(text, text, text) from public, anon;
grant execute on function public.create_account_with_widget(text, text, text) to authenticated, service_role;
