-- ============================================================================
-- Self-serve plan, phase 2: per-client data isolation
-- ============================================================================
-- Before this migration a user linked to a reseller in user_resellers could
-- reach every tenant of that reseller, and a user could write their own
-- user_resellers row. Client logins were stored there with role 'client', so a
-- client saw every other client of the same reseller.
--
-- After it:
--   * user_resellers holds reseller staff only (admin, manager, viewer) and
--     users can read their own rows but never write them.
--   * A client reaches tenants through a billing account: account_members
--     links a user to billing_accounts, and tenants.billing_account_id links a
--     tenant to its account.
--   * One function decides tenant access everywhere: can_access_tenant().
--     Every tenant-scoped policy calls it, and the server routes call the same
--     check through user_can_access_tenant().
--   * New users are linked to their tenant only once their email is confirmed
--     (or on first sign-in with a provider that verified the email, such as
--     Google). Linking never touches user_resellers.
--
-- Re-runnable: every step checks what exists first. Tables that exist only on
-- some databases (ai_settings, system_signals, booking_*) are skipped when
-- absent. All existing policies on the tables below are replaced, except
-- policies that apply to the service_role only.
-- ============================================================================

-- ── 1. New tables ──────────────────────────────────────────────────────────

create table if not exists public.platform_settings (
  key text primary key,
  value jsonb not null default 'null'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.billing_accounts (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  name text not null,
  owner_user_id uuid references auth.users(id) on delete set null,
  billing_email text,
  country_code text,
  currency text,
  provider text,
  provider_customer_id text,
  provider_auth_code text,
  status text not null default 'unpaid',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_accounts_kind_check
    check (kind in ('direct', 'reseller_managed')),
  constraint billing_accounts_status_check
    check (status in ('unpaid', 'active', 'past_due', 'suspended', 'ending', 'ended', 'managed'))
);

create table if not exists public.account_members (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.billing_accounts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member',
  active_tenant_id uuid references public.tenants(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint account_members_role_check check (role in ('owner', 'admin', 'member')),
  constraint account_members_account_user_key unique (account_id, user_id)
);

create index if not exists idx_account_members_user on public.account_members(user_id);

alter table public.tenants
  add column if not exists billing_account_id uuid references public.billing_accounts(id) on delete set null;
alter table public.tenants
  add column if not exists allowed_domains text[] not null default '{}';

create index if not exists idx_tenants_billing_account on public.tenants(billing_account_id);

-- Provider fields stay server-side: signed-in users may read only these columns.
revoke all on table public.platform_settings from anon, authenticated;
revoke all on table public.billing_accounts from anon, authenticated;
revoke all on table public.account_members from anon, authenticated;
grant select (id, kind, name, owner_user_id, billing_email, country_code, currency, status, created_at, updated_at)
  on table public.billing_accounts to authenticated;
grant select on table public.account_members to authenticated;
grant all on table public.platform_settings, public.billing_accounts, public.account_members to service_role;

-- ── 2. Staff roles only in user_resellers ─────────────────────────────────

-- Move client logins (any role other than admin, manager or viewer) to their
-- own billing account first, so nobody loses access to their own tenant.
-- 2a. Every tenant gets a billing account. Existing tenants are managed by
--     their reseller, so they get a reseller_managed account in status
--     'managed' (billing stays as it is today).
do $$
declare
  t record;
  v_account uuid;
begin
  for t in
    select id, coalesce(nullif(btrim(name), ''), to_jsonb(tenants) ->> 'tenant_id', id::text) as account_name,
           nullif(lower(btrim(to_jsonb(tenants) ->> 'email')), '') as email
      from public.tenants
     where billing_account_id is null
  loop
    insert into public.billing_accounts (kind, name, billing_email, status)
    values ('reseller_managed', t.account_name, t.email, 'managed')
    returning id into v_account;

    update public.tenants set billing_account_id = v_account where id = t.id;
  end loop;
end $$;

-- 2b. Move client rows out of user_resellers.
do $$
declare
  r record;
  v_tenant uuid;
  v_account uuid;
  v_moved int := 0;
  v_unmatched int := 0;
begin
  for r in
    select ur.user_id, ur.reseller_id, ur.active_tenant_id, u.email
      from public.user_resellers ur
      left join auth.users u on u.id = ur.user_id
     where ur.role is null or ur.role not in ('admin', 'manager', 'viewer')
  loop
    -- The tenant whose email is the user's email is theirs; otherwise the
    -- tenant they last had open, if it belongs to the same reseller.
    select t.id, t.billing_account_id into v_tenant, v_account
      from public.tenants t
     where t.reseller_id = r.reseller_id
       and r.email is not null
       and lower(btrim(to_jsonb(t) ->> 'email')) = lower(btrim(r.email))
     order by t.created_at nulls last, t.id
     limit 1;

    if v_tenant is null and r.active_tenant_id is not null then
      select t.id, t.billing_account_id into v_tenant, v_account
        from public.tenants t
       where t.id = r.active_tenant_id and t.reseller_id = r.reseller_id;
    end if;

    if v_tenant is not null and v_account is not null then
      insert into public.account_members (account_id, user_id, role, active_tenant_id)
      values (v_account, r.user_id, 'owner', v_tenant)
      on conflict (account_id, user_id) do nothing;

      update public.billing_accounts
         set owner_user_id = r.user_id, updated_at = now()
       where id = v_account and owner_user_id is null;

      v_moved := v_moved + 1;
    else
      v_unmatched := v_unmatched + 1;
    end if;

    delete from public.user_resellers
     where user_id = r.user_id and reseller_id = r.reseller_id
       and (role is null or role not in ('admin', 'manager', 'viewer'));
    v_tenant := null;
    v_account := null;
  end loop;

  raise notice 'client logins moved to their own account: %, removed with no matching tenant: %', v_moved, v_unmatched;
end $$;

-- 2c. Only staff roles from now on.
do $$
declare
  c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'public.user_resellers'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%role%'
  loop
    execute format('alter table public.user_resellers drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.user_resellers
  add constraint user_resellers_role_check check (role in ('admin', 'manager', 'viewer'));

-- ── 3. Access functions ───────────────────────────────────────────────────
-- SECURITY DEFINER so policies can call them without recursing into the RLS
-- of the tables they read. search_path is pinned and every name is qualified.

create or replace function public.user_is_reseller_staff(p_user uuid, p_reseller uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null
     and p_reseller is not null
     and exists (
       select 1
         from public.user_resellers ur
        where ur.user_id = p_user
          and ur.reseller_id = p_reseller
          and ur.role in ('admin', 'manager', 'viewer')
     );
$$;

create or replace function public.user_can_access_tenant(p_user uuid, p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null
     and p_tenant is not null
     and (
       exists (
         select 1
           from public.tenants t
           join public.user_resellers ur on ur.reseller_id = t.reseller_id
          where t.id = p_tenant
            and ur.user_id = p_user
            and ur.role in ('admin', 'manager', 'viewer')
       )
       or exists (
         select 1
           from public.tenants t
           join public.account_members am on am.account_id = t.billing_account_id
          where t.id = p_tenant
            and am.user_id = p_user
       )
     );
$$;

create or replace function public.user_can_access_account(p_user uuid, p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null
     and p_account is not null
     and (
       exists (
         select 1
           from public.account_members am
          where am.account_id = p_account
            and am.user_id = p_user
       )
       or exists (
         select 1
           from public.tenants t
           join public.user_resellers ur on ur.reseller_id = t.reseller_id
          where t.billing_account_id = p_account
            and ur.user_id = p_user
            and ur.role in ('admin', 'manager', 'viewer')
       )
     );
$$;

create or replace function public.can_access_tenant(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.user_can_access_tenant(auth.uid(), p_tenant);
$$;

-- For tables whose tenant column may hold the tenant's id or its text slug.
create or replace function public.can_access_tenant_ref(p_tenant text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.tenants t
     where (t.id::text = p_tenant or to_jsonb(t) ->> 'tenant_id' = p_tenant)
       and public.user_can_access_tenant(auth.uid(), t.id)
  );
$$;

create or replace function public.can_access_account(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.user_can_access_account(auth.uid(), p_account);
$$;

create or replace function public.is_reseller_staff(p_reseller uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.user_is_reseller_staff(auth.uid(), p_reseller);
$$;

-- A reseller row is readable by its staff and by clients whose tenant sits
-- under it (the client console shows the reseller's name and slug).
create or replace function public.can_read_reseller(p_reseller uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.user_is_reseller_staff(auth.uid(), p_reseller)
      or exists (
        select 1
          from public.tenants t
          join public.account_members am on am.account_id = t.billing_account_id
         where t.reseller_id = p_reseller
           and am.user_id = auth.uid()
      );
$$;

-- The tenant the client console opens for the signed-in user.
-- Order: the tenant a staff user picked, the tenant a client picked, the
-- client's first tenant, then the staff user's first tenant.
create or replace function public.resolve_client_tenant()
returns table (tenant_id uuid, reseller_id uuid, reseller_slug text, access text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;

  return query
  with picks as (
    -- 1. Staff: the client they picked, if it is still under their reseller.
    select t.id, t.reseller_id, 1 as rank,
           coalesce((to_jsonb(ur) ->> 'is_primary')::boolean, false) as primary_link,
           (to_jsonb(ur) ->> 'created_at')::timestamptz as linked_at,
           'staff'::text as access
      from public.user_resellers ur
      join public.tenants t on t.id = ur.active_tenant_id and t.reseller_id = ur.reseller_id
     where ur.user_id = v_uid and ur.role in ('admin', 'manager', 'viewer')
    union all
    -- 2. Client: the tenant they picked, if it is still in their account.
    select t.id, t.reseller_id, 2, am.role = 'owner', am.created_at, 'member'
      from public.account_members am
      join public.tenants t on t.id = am.active_tenant_id and t.billing_account_id = am.account_id
     where am.user_id = v_uid
    union all
    -- 3. Client: the first tenant of their account.
    select first_t.id, first_t.reseller_id, 3, am.role = 'owner', am.created_at, 'member'
      from public.account_members am
      cross join lateral (
        select t.id, t.reseller_id
          from public.tenants t
         where t.billing_account_id = am.account_id
         order by t.created_at nulls last, t.id
         limit 1
      ) first_t
     where am.user_id = v_uid
    union all
    -- 4. Staff: the first tenant of their reseller.
    select first_t.id, first_t.reseller_id, 4,
           coalesce((to_jsonb(ur) ->> 'is_primary')::boolean, false),
           (to_jsonb(ur) ->> 'created_at')::timestamptz,
           'staff'
      from public.user_resellers ur
      cross join lateral (
        select t.id, t.reseller_id
          from public.tenants t
         where t.reseller_id = ur.reseller_id
         order by t.created_at nulls last, t.id
         limit 1
      ) first_t
     where ur.user_id = v_uid and ur.role in ('admin', 'manager', 'viewer')
  )
  select p.id, p.reseller_id, nullif(coalesce(to_jsonb(r) ->> 'slug', to_jsonb(r) ->> 'tenant_id'), ''), p.access
    from picks p
    left join public.resellers r on r.id = p.reseller_id
   order by p.rank, p.primary_link desc, p.linked_at nulls last
   limit 1;
end;
$$;

-- Remember which tenant the user has open. Refuses tenants the user cannot reach.
create or replace function public.set_active_tenant(p_tenant uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_reseller uuid;
  v_account uuid;
begin
  if v_uid is null or not public.user_can_access_tenant(v_uid, p_tenant) then
    raise exception 'No access to this tenant' using errcode = '42501';
  end if;

  select t.reseller_id, t.billing_account_id into v_reseller, v_account
    from public.tenants t
   where t.id = p_tenant;

  update public.user_resellers
     set active_tenant_id = p_tenant
   where user_id = v_uid
     and reseller_id = v_reseller
     and role in ('admin', 'manager', 'viewer');

  update public.account_members
     set active_tenant_id = p_tenant
   where user_id = v_uid
     and account_id = v_account;
end;
$$;

revoke execute on function public.user_is_reseller_staff(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.user_can_access_tenant(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.user_can_access_account(uuid, uuid) from public, anon, authenticated;
grant execute on function public.user_is_reseller_staff(uuid, uuid) to service_role;
grant execute on function public.user_can_access_tenant(uuid, uuid) to service_role;
grant execute on function public.user_can_access_account(uuid, uuid) to service_role;

revoke execute on function public.can_access_tenant(uuid) from public, anon;
revoke execute on function public.can_access_tenant_ref(text) from public, anon;
revoke execute on function public.can_access_account(uuid) from public, anon;
revoke execute on function public.is_reseller_staff(uuid) from public, anon;
revoke execute on function public.can_read_reseller(uuid) from public, anon;
revoke execute on function public.resolve_client_tenant() from public, anon;
revoke execute on function public.set_active_tenant(uuid) from public, anon;
grant execute on function public.can_access_tenant(uuid) to authenticated, service_role;
grant execute on function public.can_access_tenant_ref(text) to authenticated, service_role;
grant execute on function public.can_access_account(uuid) to authenticated, service_role;
grant execute on function public.is_reseller_staff(uuid) to authenticated, service_role;
grant execute on function public.can_read_reseller(uuid) to authenticated, service_role;
grant execute on function public.resolve_client_tenant() to authenticated, service_role;
grant execute on function public.set_active_tenant(uuid) to authenticated, service_role;

-- ── 4. Tenant columns only staff may change ──────────────────────────────
-- RLS lets a client update their own tenant (widget settings). These columns
-- decide ownership and billing, so only staff of the tenant's reseller (or the
-- server with the service role) may change them.

create or replace function public.guard_tenant_owner_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_old jsonb;
  v_new jsonb;
  v_col text;
begin
  if tg_op = 'INSERT' then
    if new.billing_account_id is null then
      -- Every tenant belongs to a billing account. A tenant the reseller
      -- creates is billed through the reseller ('managed').
      insert into public.billing_accounts (kind, name, billing_email, status)
      values (
        'reseller_managed',
        coalesce(nullif(btrim(new.name), ''), new.tenant_id, new.id::text),
        nullif(lower(btrim(to_jsonb(new) ->> 'email')), ''),
        'managed'
      )
      returning id into new.billing_account_id;
    elsif v_uid is not null
       and not public.user_can_access_account(v_uid, new.billing_account_id) then
      raise exception 'No access to this billing account' using errcode = '42501';
    end if;
    return new;
  end if;

  -- No signed-in user: service role, SQL editor or migrations.
  if v_uid is null then
    return new;
  end if;

  if public.user_is_reseller_staff(v_uid, old.reseller_id) then
    if new.reseller_id is distinct from old.reseller_id
       and not public.user_is_reseller_staff(v_uid, new.reseller_id) then
      raise exception 'Only staff of the new reseller can move a tenant there' using errcode = '42501';
    end if;
    return new;
  end if;

  v_old := to_jsonb(old);
  v_new := to_jsonb(new);
  foreach v_col in array array[
    'reseller_id', 'billing_account_id', 'plan_tier', 'pricing_tier_key', 'mrr',
    'stripe_subscription_id', 'stripe_customer_id', 'is_active', 'show_ovg_branding'
  ] loop
    if (v_old -> v_col) is distinct from (v_new -> v_col) then
      raise exception 'Only the reseller can change %', v_col using errcode = '42501';
    end if;
  end loop;

  return new;
end;
$$;

revoke execute on function public.guard_tenant_owner_columns() from public, anon, authenticated;

drop trigger if exists guard_tenant_owner_columns on public.tenants;
create trigger guard_tenant_owner_columns
  before insert or update on public.tenants
  for each row execute function public.guard_tenant_owner_columns();

-- ── 5. Policies ────────────────────────────────────────────────────────────
-- Drop every policy on the tables below (except service_role-only ones, which
-- the service role does not need but which do no harm) and create one known
-- set. This also removes policies that were added on the live database outside
-- the migrations.

create or replace function pg_temp.reset_policies(p_table text)
returns boolean
language plpgsql
as $$
declare
  p record;
begin
  if to_regclass('public.' || p_table) is null then
    return false;
  end if;

  execute format('alter table public.%I enable row level security', p_table);

  for p in
    select policyname
      from pg_policies
     where schemaname = 'public'
       and tablename = p_table
       and roles <> array['service_role']::name[]
  loop
    execute format('drop policy %I on public.%I', p.policyname, p_table);
  end loop;

  return true;
end;
$$;

do $$
begin
  -- tenants: clients and staff read and update the tenants they can reach;
  -- only reseller staff create or delete them.
  if pg_temp.reset_policies('tenants') then
    create policy tenants_read on public.tenants
      for select to authenticated using (public.can_access_tenant(id));
    create policy tenants_update on public.tenants
      for update to authenticated
      using (public.can_access_tenant(id))
      with check (public.can_access_tenant(id));
    create policy tenants_insert on public.tenants
      for insert to authenticated with check (public.is_reseller_staff(reseller_id));
    create policy tenants_delete on public.tenants
      for delete to authenticated using (public.is_reseller_staff(reseller_id));
  end if;

  -- user_resellers: read your own staff links; no writes from the browser.
  if pg_temp.reset_policies('user_resellers') then
    create policy users_read_own_reseller_links on public.user_resellers
      for select to authenticated using (user_id = auth.uid());
  end if;

  -- resellers: no longer readable by everyone.
  if pg_temp.reset_policies('resellers') then
    create policy resellers_read on public.resellers
      for select to authenticated using (public.can_read_reseller(id));
  end if;

  if pg_temp.reset_policies('billing_accounts') then
    create policy billing_accounts_read on public.billing_accounts
      for select to authenticated using (public.can_access_account(id));
  end if;

  if pg_temp.reset_policies('account_members') then
    create policy account_members_read on public.account_members
      for select to authenticated
      using (user_id = auth.uid() or public.can_access_account(account_id));
  end if;

  -- platform_settings: server only.
  perform pg_temp.reset_policies('platform_settings');

  if pg_temp.reset_policies('chat_messages') then
    create policy "Users can read chat messages for their tenants" on public.chat_messages
      for select to authenticated using (public.can_access_tenant(tenant_id));
    create policy "Users can insert own chat messages" on public.chat_messages
      for insert to authenticated
      with check (sender_id = auth.uid() and public.can_access_tenant(tenant_id));
    create policy "Users can update own chat messages" on public.chat_messages
      for update to authenticated
      using (sender_id = auth.uid() and public.can_access_tenant(tenant_id))
      with check (sender_id = auth.uid() and public.can_access_tenant(tenant_id));
    create policy "Users can delete own chat messages" on public.chat_messages
      for delete to authenticated
      using (sender_id = auth.uid() and public.can_access_tenant(tenant_id));
  end if;

  if pg_temp.reset_policies('tenant_logs') then
    create policy "Users can read logs for their tenants" on public.tenant_logs
      for select to authenticated using (public.can_access_tenant(tenant_id));
  end if;

  if pg_temp.reset_policies('action_logs') then
    create policy "Users can read action logs for their tenants" on public.action_logs
      for select to authenticated using (public.can_access_tenant(tenant_id));
    create policy users_insert_own_tenant_action_logs on public.action_logs
      for insert to authenticated with check (public.can_access_tenant(tenant_id));
  end if;

  if pg_temp.reset_policies('client_memories') then
    create policy users_write_own_tenant_client_memories on public.client_memories
      for all to authenticated
      using (public.can_access_tenant(tenant_id))
      with check (public.can_access_tenant(tenant_id));
  end if;

  if pg_temp.reset_policies('tenant_knowledge') then
    create policy users_write_own_tenant_knowledge on public.tenant_knowledge
      for all to authenticated
      using (public.can_access_tenant(tenant_id))
      with check (public.can_access_tenant(tenant_id));
  end if;

  if pg_temp.reset_policies('tenant_voice_sessions') then
    create policy users_read_own_tenant_voice_sessions on public.tenant_voice_sessions
      for select to authenticated using (public.can_access_tenant(tenant_id));
  end if;

  if pg_temp.reset_policies('vehicles') then
    create policy users_access_own_tenant_vehicles on public.vehicles
      for all to authenticated
      using (public.can_access_tenant(tenant_id))
      with check (public.can_access_tenant(tenant_id));
  end if;

  if pg_temp.reset_policies('conversation_mute_state') then
    create policy resellers_manage_mute on public.conversation_mute_state
      for all to authenticated
      using (public.can_access_tenant_ref(tenant_id::text))
      with check (public.can_access_tenant_ref(tenant_id::text));
  end if;

  -- Alerts are a reseller console feature.
  if pg_temp.reset_policies('intent_alerts') then
    create policy resellers_see_own_alerts on public.intent_alerts
      for all to authenticated
      using (public.is_reseller_staff(reseller_id))
      with check (public.is_reseller_staff(reseller_id));
  end if;

  if pg_temp.reset_policies('system_signals') then
    execute $p$
      create policy "Users can read signals for their tenants" on public.system_signals
        for select to authenticated using (public.can_access_tenant(tenant_id))
    $p$;
  end if;

  if pg_temp.reset_policies('booking_slots') then
    execute $p$
      create policy booking_slots_reseller_access on public.booking_slots
        for all to authenticated
        using (public.can_access_tenant(tenant_id))
        with check (public.can_access_tenant(tenant_id))
    $p$;
  end if;

  if pg_temp.reset_policies('booking_appointments') then
    execute $p$
      create policy booking_appointments_reseller_access on public.booking_appointments
        for all to authenticated
        using (public.can_access_tenant(tenant_id))
        with check (public.can_access_tenant(tenant_id))
    $p$;
  end if;

  -- ai_settings: its only policy compared reseller_id with the user's id and
  -- never matched. Nothing in the app reads it from the browser; server only.
  perform pg_temp.reset_policies('ai_settings');

  -- Server-only tables: RLS on, no user policies.
  perform pg_temp.reset_policies('visitor_memories');
  perform pg_temp.reset_policies('tenant_appointments');
  perform pg_temp.reset_policies('conversation_read_state');
end $$;

-- ── 5b. Table privileges ─────────────────────────────────────────────────
-- RLS decides which rows a signed-in user reaches, but Postgres first checks
-- that the role may use the table at all. Hosted Supabase projects usually
-- grant that through default privileges; a fresh local or CI stack may not.
-- Grant exactly what the policies above are written for, so the same rules
-- hold everywhere. Nothing is granted to anon: signed-out visitors reach data
-- only through the public widget functions.

create or replace function pg_temp.grant_table(p_table text, p_privileges text)
returns void
language plpgsql
as $$
declare
  v_seq text;
begin
  if to_regclass('public.' || p_table) is null then
    return;
  end if;

  execute format('grant %s on table public.%I to authenticated', p_privileges, p_table);
  execute format('grant all on table public.%I to service_role', p_table);

  -- Sequences behind serial or identity columns, so inserts can take an id.
  if p_privileges ilike '%insert%' then
    for v_seq in
      select format('%I.%I', sn.nspname, s.relname)
        from pg_depend d
        join pg_class s on s.oid = d.objid and s.relkind = 'S'
        join pg_namespace sn on sn.oid = s.relnamespace
       where d.refobjid = ('public.' || quote_ident(p_table))::regclass
         and d.deptype in ('a', 'i')
    loop
      execute format('grant usage, select on sequence %s to authenticated, service_role', v_seq);
    end loop;
  end if;
end;
$$;

do $$
begin
  perform pg_temp.grant_table('tenants', 'select, insert, update, delete');
  perform pg_temp.grant_table('user_resellers', 'select');
  perform pg_temp.grant_table('resellers', 'select');
  perform pg_temp.grant_table('chat_messages', 'select, insert, update, delete');
  perform pg_temp.grant_table('tenant_logs', 'select');
  perform pg_temp.grant_table('action_logs', 'select, insert');
  perform pg_temp.grant_table('client_memories', 'select, insert, update, delete');
  perform pg_temp.grant_table('tenant_knowledge', 'select, insert, update, delete');
  perform pg_temp.grant_table('tenant_voice_sessions', 'select');
  perform pg_temp.grant_table('vehicles', 'select, insert, update, delete');
  perform pg_temp.grant_table('conversation_mute_state', 'select, insert, update, delete');
  perform pg_temp.grant_table('intent_alerts', 'select, insert, update, delete');
  perform pg_temp.grant_table('system_signals', 'select');
  perform pg_temp.grant_table('booking_slots', 'select, insert, update, delete');
  perform pg_temp.grant_table('booking_appointments', 'select, insert, update, delete');
end $$;

-- ── 6. Linking new users ───────────────────────────────────────────────────

-- Links a user to the billing account of every tenant whose email is theirs.
create or replace function public.link_user_to_tenant_accounts(p_user uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
begin
  if p_user is null or p_email is null or btrim(p_email) = '' then
    return;
  end if;

  for t in
    select id, billing_account_id
      from public.tenants
     where billing_account_id is not null
       and lower(btrim(to_jsonb(tenants) ->> 'email')) = lower(btrim(p_email))
  loop
    insert into public.account_members (account_id, user_id, role, active_tenant_id)
    values (t.billing_account_id, p_user, 'owner', t.id)
    on conflict (account_id, user_id) do nothing;

    update public.billing_accounts
       set owner_user_id = p_user, updated_at = now()
     where id = t.billing_account_id and owner_user_id is null;
  end loop;
end;
$$;

revoke execute on function public.link_user_to_tenant_accounts(uuid, text) from public, anon, authenticated;

-- On sign-up: link only when a provider such as Google has already verified the
-- email. An email-and-password sign-up waits for its confirmation link.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null
     and coalesce(new.raw_app_meta_data ->> 'provider', 'email') <> 'email' then
    begin
      perform public.link_user_to_tenant_accounts(new.id, new.email);
    exception when others then
      raise warning 'handle_new_user: could not link user %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;

-- A new tenant, or a tenant whose email changes, is linked to the user who
-- already has a confirmed login with that email.
create or replace function public.handle_tenant_email_linked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := nullif(lower(btrim(to_jsonb(new) ->> 'email')), '');
  u record;
begin
  if v_email is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and v_email is not distinct from nullif(lower(btrim(to_jsonb(old) ->> 'email')), '') then
    return new;
  end if;

  begin
    for u in
      select id, email
        from auth.users
       where lower(btrim(email)) = v_email
         and email_confirmed_at is not null
    loop
      perform public.link_user_to_tenant_accounts(u.id, u.email);
    end loop;
  exception when others then
    raise warning 'handle_tenant_email_linked: could not link tenant %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke execute on function public.handle_tenant_email_linked() from public, anon, authenticated;

drop trigger if exists link_tenant_email_to_user on public.tenants;
create trigger link_tenant_email_to_user
  after insert or update on public.tenants
  for each row execute function public.handle_tenant_email_linked();

-- When an email address is confirmed for the first time.
create or replace function public.handle_user_email_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.link_user_to_tenant_accounts(new.id, new.email);
  exception when others then
    raise warning 'handle_user_email_confirmed: could not link user %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_email_confirmed() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists on_auth_user_email_confirmed on auth.users;
create trigger on_auth_user_email_confirmed
  after update of email_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.handle_user_email_confirmed();
