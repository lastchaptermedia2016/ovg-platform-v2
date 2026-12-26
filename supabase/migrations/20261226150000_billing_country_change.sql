-- Lets a direct customer correct the country they chose at onboarding.
--
-- The country sets the billing currency (ZAR for South Africa, USD elsewhere)
-- and whether card checkout is open (billing_checkout_allowed). It was fixed
-- at onboarding, so a customer who picked the wrong country was stuck on the
-- wrong currency with checkout closed. It may now be changed until money is
-- involved: no plan, no saved card and no payment ever started. After that
-- the currency of past payments and the plan price must not drift.
--
-- Server only, like the other billing functions: the console's route checks
-- that the caller owns the account first.

-- The currency an account in this country is billed in. The same rule
-- create_account_with_widget() applies when the account is made.
create or replace function public.billing_currency_for_country(p_country text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when upper(btrim(coalesce(p_country, ''))) = 'ZA' then 'ZAR' else 'USD' end;
$$;

-- Whether the account's billing country may still be changed.
create or replace function public.billing_country_editable(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.billing_accounts a
     where a.id = p_account
       and a.kind = 'direct'
       and a.status = 'unpaid'
       and a.provider_auth_code is null
       and not exists (select 1 from public.billing_subscriptions s where s.account_id = a.id)
       and not exists (select 1 from public.billing_payments p where p.account_id = a.id)
  );
$$;

-- Sets the billing country and the currency that follows from it.
-- Refuses (55000) once the account has a plan, a card or any payment.
create or replace function public.billing_set_country(
  p_account uuid,
  p_country text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_country text := upper(btrim(coalesce(p_country, '')));
  v_currency text;
  ba public.billing_accounts%rowtype;
begin
  if v_country !~ '^[A-Z]{2}$' then
    raise exception 'Choose your country' using errcode = '22023';
  end if;

  -- Same lock billing_begin_payment takes, so a payment can't start halfway.
  select * into ba from public.billing_accounts a where a.id = p_account for update;
  if ba.id is null then
    raise exception 'This account was not found' using errcode = '55000';
  end if;
  if not public.billing_country_editable(p_account) then
    raise exception 'Your country can no longer be changed here, because this account has a plan or a payment. Please contact us to change it.'
      using errcode = '55000';
  end if;

  v_currency := public.billing_currency_for_country(v_country);
  if ba.country_code is distinct from v_country or ba.currency is distinct from v_currency then
    update public.billing_accounts
       set country_code = v_country, currency = v_currency, updated_at = p_now
     where id = p_account;
  end if;

  return jsonb_build_object('country', v_country, 'currency', v_currency);
end;
$$;

revoke execute on function public.billing_currency_for_country(text) from public, anon, authenticated;
revoke execute on function public.billing_country_editable(uuid) from public, anon, authenticated;
revoke execute on function public.billing_set_country(uuid, text, timestamptz) from public, anon, authenticated;

grant execute on function public.billing_currency_for_country(text) to service_role;
grant execute on function public.billing_country_editable(uuid) to service_role;
grant execute on function public.billing_set_country(uuid, text, timestamptz) to service_role;
