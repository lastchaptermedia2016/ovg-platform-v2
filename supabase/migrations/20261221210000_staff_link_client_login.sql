-- Reseller staff link a client's login to that client by hand.
--
-- Until confirmation emails can be sent, an email-and-password sign-up is
-- never linked to a tenant automatically (nobody has proved they own the
-- mailbox). Reseller admins and managers can link the login themselves once
-- the client tells them they have signed up.
--
-- Rules:
--   * Listing a tenant's logins: any staff of the tenant's reseller.
--   * Linking and removing: reseller admins and managers only.
--   * Only tenants billed through the reseller (reseller_managed accounts).
--     A client that pays directly manages its own logins.
--
-- Re-runnable: every object is created with "create or replace".

-- ── Who may manage a tenant's logins ─────────────────────────────────────
-- Returns the tenant's billing account when the signed-in user may change
-- its logins; raises otherwise.
create or replace function public.client_login_account_for_staff(p_tenant uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_reseller uuid;
  v_account uuid;
  v_kind text;
begin
  select t.reseller_id, t.billing_account_id, a.kind
    into v_reseller, v_account, v_kind
    from public.tenants t
    left join public.billing_accounts a on a.id = t.billing_account_id
   where t.id = p_tenant;

  if v_uid is null
     or v_reseller is null
     or not exists (
       select 1
         from public.user_resellers ur
        where ur.user_id = v_uid
          and ur.reseller_id = v_reseller
          and ur.role in ('admin', 'manager')
     ) then
    raise exception 'Only reseller admins and managers can change client logins'
      using errcode = '42501';
  end if;

  if v_account is null or v_kind <> 'reseller_managed' then
    raise exception 'This client manages its own logins'
      using errcode = 'P0001', hint = 'direct_account';
  end if;

  return v_account;
end;
$$;

-- ── List the logins linked to a tenant ───────────────────────────────────
create or replace function public.list_client_logins(p_tenant uuid)
returns table (user_id uuid, email text, role text, signed_up_at timestamptz, linked_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_reseller uuid;
begin
  select t.reseller_id into v_reseller from public.tenants t where t.id = p_tenant;

  if not public.user_is_reseller_staff(auth.uid(), v_reseller) then
    raise exception 'Only reseller staff can see client logins' using errcode = '42501';
  end if;

  return query
    select m.user_id, u.email::text, m.role, u.created_at, m.created_at
      from public.tenants t
      join public.account_members m on m.account_id = t.billing_account_id
      join auth.users u on u.id = m.user_id
     where t.id = p_tenant
     order by m.created_at;
end;
$$;

-- ── Link a login (by its email address) to a tenant ──────────────────────
-- Returns 'linked' or 'already_linked'. Raises P0002 when nobody has signed
-- up with that email yet.
create or replace function public.link_client_login(p_tenant uuid, p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := public.client_login_account_for_staff(p_tenant);
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_user uuid;
  v_has_owner boolean;
begin
  if v_email = '' then
    raise exception 'Enter the email address your client signed up with'
      using errcode = '22023';
  end if;

  select u.id into v_user
    from auth.users u
   where lower(u.email) = v_email
   limit 1;

  if v_user is null then
    raise exception 'No login with that email yet' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.account_members m
     where m.account_id = v_account and m.user_id = v_user
  ) then
    return 'already_linked';
  end if;

  select exists (
    select 1 from public.account_members m
     where m.account_id = v_account and m.role = 'owner'
  ) into v_has_owner;

  insert into public.account_members (account_id, user_id, role, active_tenant_id)
  values (v_account, v_user, case when v_has_owner then 'member' else 'owner' end, p_tenant);

  update public.billing_accounts
     set owner_user_id = v_user, updated_at = now()
   where id = v_account and owner_user_id is null;

  return 'linked';
end;
$$;

-- ── Remove a login from a tenant ─────────────────────────────────────────
create or replace function public.unlink_client_login(p_tenant uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := public.client_login_account_for_staff(p_tenant);
begin
  delete from public.account_members m
   where m.account_id = v_account and m.user_id = p_user;

  update public.billing_accounts
     set owner_user_id = null, updated_at = now()
   where id = v_account and owner_user_id = p_user;
end;
$$;

revoke execute on function public.client_login_account_for_staff(uuid) from public, anon, authenticated;
revoke execute on function public.list_client_logins(uuid) from public, anon;
revoke execute on function public.link_client_login(uuid, text) from public, anon;
revoke execute on function public.unlink_client_login(uuid, uuid) from public, anon;
grant execute on function public.client_login_account_for_staff(uuid) to service_role;
grant execute on function public.list_client_logins(uuid) to authenticated, service_role;
grant execute on function public.link_client_login(uuid, text) to authenticated, service_role;
grant execute on function public.unlink_client_login(uuid, uuid) to authenticated, service_role;
