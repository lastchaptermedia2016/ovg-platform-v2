-- ============================================================================
-- Self-serve phase 4: plans, entitlements, metering and caps
-- ============================================================================
--
-- What this adds:
--   * plans and plan_prices: the four widget plans with their limits,
--     features and ZAR and USD prices (provider_price_ref stays null until
--     the billing provider phase).
--   * billing_accounts.plan_key: the plan an account is on. Phase 6 sets it
--     from the subscription; until then nothing paid is live.
--   * usage_counters, metered_conversations, usage_credits: what an account
--     used this period, which conversations were billed (each once), and the
--     top-up credit it holds.
--   * usage_cost_log: what every widget turn cost to serve (tokens, model,
--     voice), for margins. Server writes only.
--   * widget_threads: the server-issued conversation thread of a widget
--     visitor, so turns are counted on the server, never by the browser.
--   * get_usage_state, record_usage, release_usage_alert and
--     widget_begin_turn: the only way usage is read and written.
--   * platform_settings rows for every cost limit the widget routes read.
--
-- Who is capped:
--   * Tenants without a billing account (reseller demo tenants), accounts of
--     kind reseller_managed and accounts in status 'managed': never capped.
--     Their usage is still counted, so the cost of serving them is visible.
--   * 'unpaid' accounts: the preview allowance in platform_settings.
--   * 'active', 'past_due', 'ending': their plan's allowance plus credit.
--   * 'suspended', 'ended': no allowance; only credit they still hold.
--
-- The usage period is the calendar month in UTC (usage_period_bounds). The
-- billing provider phase replaces that one function with the subscription's
-- own period, so nothing else changes then.
--
-- Re-runnable: tables and columns are created only when missing, functions
-- are replaced, seed rows are inserted only when missing.
-- ============================================================================

-- ── 1. Plans and prices ────────────────────────────────────────────────────

create table if not exists public.plans (
  key text primary key,
  name text not null,
  sort_order integer not null,
  conversations_included integer not null,
  voice_seconds_included integer not null,
  max_widgets integer not null,
  max_domains_per_widget integer not null,
  -- true when one allowance is shared by all of the account's widgets.
  allowance_shared boolean not null default false,
  features jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plans_key_format check (key ~ '^[a-z][a-z0-9_]*$'),
  constraint plans_limits_check check (
    conversations_included >= 0
    and voice_seconds_included >= 0
    and max_widgets >= 1
    and max_domains_per_widget >= 1
  ),
  constraint plans_features_object check (jsonb_typeof(features) = 'object')
);

create table if not exists public.plan_prices (
  id uuid primary key default gen_random_uuid(),
  plan_key text not null references public.plans(key) on delete cascade,
  currency text not null,
  billing_interval text not null default 'month',
  amount_minor integer not null,
  provider text,
  provider_price_ref text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plan_prices_currency_check check (currency in ('ZAR', 'USD')),
  constraint plan_prices_interval_check check (billing_interval in ('month')),
  constraint plan_prices_amount_check check (amount_minor > 0),
  constraint plan_prices_plan_currency_interval_key unique (plan_key, currency, billing_interval)
);

alter table public.billing_accounts
  add column if not exists plan_key text references public.plans(key);

-- The account's team may read which plan it is on, like its status.
grant select (plan_key) on table public.billing_accounts to authenticated;

-- Seed the plans exactly as in the plan's limits table. Existing rows are
-- left alone, so a later price or limit change made in the database stands.
insert into public.plans
  (key, name, sort_order, conversations_included, voice_seconds_included,
   max_widgets, max_domains_per_widget, allowance_shared, features)
values
  ('starter', 'Starter', 1,   500,   6000,  1, 1, false,
   '{"badge_off": false, "live_inbox": false, "white_label": false, "workspace_switcher": false}'),
  ('growth',  'Growth',  2,  2000,  24000,  1, 2, false,
   '{"badge_off": true,  "live_inbox": true,  "white_label": false, "workspace_switcher": false}'),
  ('pro',     'Pro',     3,  6000,  72000,  1, 5, false,
   '{"badge_off": true,  "live_inbox": true,  "white_label": true,  "workspace_switcher": false}'),
  ('agency',  'Agency',  4, 15000, 180000, 10, 2, true,
   '{"badge_off": true,  "live_inbox": true,  "white_label": true,  "workspace_switcher": true}')
on conflict (key) do nothing;

insert into public.plan_prices (plan_key, currency, amount_minor)
values
  ('starter', 'ZAR',  49900), ('starter', 'USD',  2900),
  ('growth',  'ZAR', 129900), ('growth',  'USD',  6900),
  ('pro',     'ZAR', 299900), ('pro',     'USD', 15900),
  ('agency',  'ZAR', 699900), ('agency',  'USD', 37900)
on conflict (plan_key, currency, billing_interval) do nothing;

-- ── 2. Usage tables ────────────────────────────────────────────────────────

create table if not exists public.usage_counters (
  account_id uuid not null references public.billing_accounts(id) on delete cascade,
  metric text not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  -- Everything used this period, from the allowance and from credit.
  used bigint not null default 0,
  -- The part of used that was paid from usage_credits.
  credit_used bigint not null default 0,
  alert_eighty_at timestamptz,
  alert_hundred_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (account_id, metric, period_start),
  constraint usage_counters_metric_check check (metric in ('conversation', 'voice_second')),
  constraint usage_counters_values_check check (used >= 0 and credit_used >= 0 and credit_used <= used),
  constraint usage_counters_period_check check (period_end > period_start)
);

create table if not exists public.metered_conversations (
  account_id uuid not null references public.billing_accounts(id) on delete cascade,
  conversation_key text not null,
  tenant_id uuid references public.tenants(id) on delete set null,
  period_start timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (account_id, conversation_key),
  constraint metered_conversations_key_check check (length(conversation_key) between 1 and 200)
);

create table if not exists public.usage_credits (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.billing_accounts(id) on delete cascade,
  metric text not null,
  quantity_total bigint not null,
  quantity_remaining bigint not null,
  source text not null,
  -- The provider's payment reference, so a repeated webhook grants once.
  provider_ref text unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint usage_credits_metric_check check (metric in ('conversation', 'voice_second')),
  constraint usage_credits_quantity_check check (
    quantity_total > 0 and quantity_remaining >= 0 and quantity_remaining <= quantity_total
  ),
  constraint usage_credits_source_check check (source in ('pack', 'grant'))
);

create index if not exists idx_usage_credits_account_metric
  on public.usage_credits(account_id, metric, expires_at);

create table if not exists public.usage_cost_log (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.billing_accounts(id) on delete set null,
  tenant_id uuid references public.tenants(id) on delete set null,
  conversation_id text,
  turn_index integer,
  model text,
  prompt_tokens integer,
  cached_tokens integer,
  completion_tokens integer,
  reasoning_tokens integer,
  tts_characters integer,
  stt_seconds numeric(10, 2),
  created_at timestamptz not null default now()
);

create index if not exists idx_usage_cost_log_account_created
  on public.usage_cost_log(account_id, created_at desc);
create index if not exists idx_usage_cost_log_tenant_created
  on public.usage_cost_log(tenant_id, created_at desc);

create table if not exists public.widget_threads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  visitor_turns integer not null default 0,
  created_at timestamptz not null default now(),
  last_turn_at timestamptz,
  constraint widget_threads_turns_check check (visitor_turns >= 0)
);

create index if not exists idx_widget_threads_tenant_created
  on public.widget_threads(tenant_id, created_at desc);

-- ── 3. Access ──────────────────────────────────────────────────────────────

alter table public.plans enable row level security;
alter table public.plan_prices enable row level security;
alter table public.usage_counters enable row level security;
alter table public.metered_conversations enable row level security;
alter table public.usage_credits enable row level security;
alter table public.usage_cost_log enable row level security;
alter table public.widget_threads enable row level security;

revoke all on table
  public.plans, public.plan_prices, public.usage_counters,
  public.metered_conversations, public.usage_credits, public.usage_cost_log,
  public.widget_threads
  from public, anon, authenticated;
grant all on table
  public.plans, public.plan_prices, public.usage_counters,
  public.metered_conversations, public.usage_credits, public.usage_cost_log,
  public.widget_threads
  to service_role;

-- The plan catalogue is public: the pricing page reads it signed out.
grant select on table public.plans to anon, authenticated;
grant select (id, plan_key, currency, billing_interval, amount_minor, is_active)
  on table public.plan_prices to anon, authenticated;

drop policy if exists plans_read_active on public.plans;
create policy plans_read_active on public.plans
  for select to anon, authenticated
  using (is_active);

drop policy if exists plan_prices_read_active on public.plan_prices;
create policy plan_prices_read_active on public.plan_prices
  for select to anon, authenticated
  using (is_active);

-- An account's own team may read its usage and credit (the billing page).
grant select on table public.usage_counters, public.usage_credits to authenticated;

drop policy if exists usage_counters_member_read on public.usage_counters;
create policy usage_counters_member_read on public.usage_counters
  for select to authenticated
  using (public.can_access_account(account_id));

drop policy if exists usage_credits_member_read on public.usage_credits;
create policy usage_credits_member_read on public.usage_credits
  for select to authenticated
  using (public.can_access_account(account_id));

-- metered_conversations, usage_cost_log and widget_threads have no policies:
-- only the service role (which bypasses row level security) reads or writes.

-- ── 4. Settings ────────────────────────────────────────────────────────────

-- Cost limits and allowances. Every number the widget routes use lives here.
insert into public.platform_settings (key, value)
values
  ('widget_kb_char_budget', '6000'::jsonb),
  ('widget_history_messages', '8'::jsonb),
  ('widget_reasoning_effort', '"low"'::jsonb),
  ('widget_model', '{"model": "openai/gpt-oss-20b", "allowed": ["openai/gpt-oss-20b"]}'::jsonb),
  ('widget_turns_per_conversation', '10'::jsonb),
  ('widget_thread_turn_cap', '40'::jsonb),
  ('widget_new_threads_per_ip_daily', '10'::jsonb),
  ('preview_conversations', '20'::jsonb),
  ('preview_voice_seconds', '300'::jsonb)
on conflict (key) do nothing;

-- Reads a whole-number setting; a missing or malformed row is an error, never
-- a silent default.
create or replace function public.platform_setting_int(p_key text)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  select ps.value into v from public.platform_settings ps where ps.key = p_key;
  if v is null then
    raise exception 'platform_settings.% is not set', p_key using errcode = 'P0002';
  end if;
  if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric)
     or (v #>> '{}')::numeric < 0 then
    raise exception 'platform_settings.% must be a whole number of zero or more', p_key
      using errcode = '22023';
  end if;
  return (v #>> '{}')::integer;
end;
$$;

-- ── 5. Period and allowance ────────────────────────────────────────────────

-- The account's current usage period: the calendar month in UTC. Phase 6
-- replaces this function with the subscription's period.
create or replace function public.usage_period_bounds(p_account uuid)
returns table (period_start timestamptz, period_end timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select date_trunc('month', now() at time zone 'UTC') at time zone 'UTC',
         (date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC';
$$;

-- What an account may use this period. capped = false means no limits apply.
create or replace function public.account_allowance(p_account uuid)
returns table (
  capped boolean,
  status text,
  plan_key text,
  conversations_included bigint,
  voice_seconds_included bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_status text;
  v_plan text;
  p record;
begin
  select ba.kind, ba.status, ba.plan_key
    into v_kind, v_status, v_plan
    from public.billing_accounts ba
   where ba.id = p_account;
  if not found then
    raise exception 'billing account % does not exist', p_account using errcode = 'P0002';
  end if;

  if v_kind = 'reseller_managed' or v_status = 'managed' then
    return query select false, v_status, v_plan, null::bigint, null::bigint;
    return;
  end if;

  if v_status = 'unpaid' then
    return query select true, v_status, v_plan,
      public.platform_setting_int('preview_conversations')::bigint,
      public.platform_setting_int('preview_voice_seconds')::bigint;
    return;
  end if;

  if v_status in ('suspended', 'ended') then
    return query select true, v_status, v_plan, 0::bigint, 0::bigint;
    return;
  end if;

  -- active, past_due, ending: the plan decides.
  if v_plan is null then
    raise exception 'billing account % is % but has no plan', p_account, v_status
      using errcode = '22023';
  end if;
  select pl.conversations_included, pl.voice_seconds_included
    into p
    from public.plans pl
   where pl.key = v_plan;
  if not found then
    raise exception 'plan % does not exist', v_plan using errcode = 'P0002';
  end if;
  return query select true, v_status, v_plan,
    p.conversations_included::bigint, p.voice_seconds_included::bigint;
end;
$$;

-- ── 6. Usage state ─────────────────────────────────────────────────────────

-- { capped, status, plan_key, period_start, period_end, metrics: { <metric>:
--   { included, used, credit_remaining, remaining } } }. remaining and
-- included are null when the account is not capped.
create or replace function public.get_usage_state(p_account uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a record;
  v_start timestamptz;
  v_end timestamptz;
  v_metrics jsonb := '{}'::jsonb;
  v_metric text;
  v_included bigint;
  v_used bigint;
  v_credit bigint;
begin
  select * into a from public.account_allowance(p_account);
  select b.period_start, b.period_end into v_start, v_end from public.usage_period_bounds(p_account) b;

  foreach v_metric in array array['conversation', 'voice_second'] loop
    select coalesce(max(uc.used), 0) into v_used
      from public.usage_counters uc
     where uc.account_id = p_account and uc.metric = v_metric and uc.period_start = v_start;

    select coalesce(sum(cr.quantity_remaining), 0) into v_credit
      from public.usage_credits cr
     where cr.account_id = p_account and cr.metric = v_metric and cr.expires_at > now();

    v_included := case v_metric
      when 'conversation' then a.conversations_included
      else a.voice_seconds_included end;

    v_metrics := v_metrics || jsonb_build_object(v_metric, jsonb_build_object(
      'included', v_included,
      'used', v_used,
      'credit_remaining', v_credit,
      'remaining', case when a.capped
        then greatest(v_included - v_used, 0) + v_credit
        else null end
    ));
  end loop;

  return jsonb_build_object(
    'capped', a.capped,
    'status', a.status,
    'plan_key', a.plan_key,
    'period_start', v_start,
    'period_end', v_end,
    'metrics', v_metrics
  );
end;
$$;

-- ── 7. Recording usage ─────────────────────────────────────────────────────

-- Records p_quantity of p_metric for an account. A conversation is recorded
-- once per conversation key (p_conversation); a repeat records nothing.
-- Usage past the allowance is paid from credit, oldest expiry first. Returns
-- { recorded, remaining, alert }: remaining is null when not capped; alert is
-- null, 'eighty' or 'hundred', and each fires once per metric per period.
create or replace function public.record_usage(
  p_account uuid,
  p_tenant uuid,
  p_metric text,
  p_quantity bigint,
  p_conversation text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  a record;
  v_start timestamptz;
  v_end timestamptz;
  v_included bigint;
  c public.usage_counters%rowtype;
  v_inserted integer;
  v_over bigint;
  v_take bigint;
  v_drawn bigint := 0;
  v_credit bigint;
  v_alert text := null;
  cr record;
begin
  if p_metric is null or p_metric not in ('conversation', 'voice_second') then
    raise exception 'unknown usage metric %', p_metric using errcode = '22023';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'usage quantity must be more than zero' using errcode = '22023';
  end if;
  if p_metric = 'conversation' then
    if p_conversation is null or btrim(p_conversation) = '' then
      raise exception 'a conversation needs its conversation key' using errcode = '22023';
    end if;
    if p_quantity <> 1 then
      raise exception 'a conversation is recorded one at a time' using errcode = '22023';
    end if;
  end if;

  select * into a from public.account_allowance(p_account);
  select b.period_start, b.period_end into v_start, v_end from public.usage_period_bounds(p_account) b;
  v_included := case p_metric when 'conversation' then a.conversations_included else a.voice_seconds_included end;

  insert into public.usage_counters (account_id, metric, period_start, period_end)
  values (p_account, p_metric, v_start, v_end)
  on conflict (account_id, metric, period_start) do nothing;

  select * into c
    from public.usage_counters uc
   where uc.account_id = p_account and uc.metric = p_metric and uc.period_start = v_start
   for update;

  if p_metric = 'conversation' then
    insert into public.metered_conversations (account_id, conversation_key, tenant_id, period_start)
    values (p_account, p_conversation, p_tenant, v_start)
    on conflict (account_id, conversation_key) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted = 0 then
      return jsonb_build_object(
        'recorded', false,
        'remaining', (public.get_usage_state(p_account) #> array['metrics', p_metric, 'remaining']),
        'alert', null
      );
    end if;
  end if;

  if a.capped then
    -- The part of this usage beyond what the allowance still covers.
    v_over := p_quantity - least(p_quantity, greatest(v_included - c.used, 0));
    if v_over > 0 then
      for cr in
        select uc.id, uc.quantity_remaining
          from public.usage_credits uc
         where uc.account_id = p_account and uc.metric = p_metric
           and uc.expires_at > now() and uc.quantity_remaining > 0
         order by uc.expires_at, uc.created_at
         for update
      loop
        exit when v_over <= 0;
        v_take := least(v_over, cr.quantity_remaining);
        update public.usage_credits
           set quantity_remaining = quantity_remaining - v_take
         where id = cr.id;
        v_over := v_over - v_take;
        v_drawn := v_drawn + v_take;
      end loop;
      -- Anything still over was used while the last unit was being served
      -- (two conversations starting at once). It is recorded, not refused.
    end if;
  end if;

  update public.usage_counters
     set used = used + p_quantity,
         credit_used = credit_used + v_drawn,
         updated_at = now()
   where account_id = p_account and metric = p_metric and period_start = v_start
  returning * into c;

  -- Alerts go to paying accounts only; the preview is not a plan.
  if a.capped and v_included > 0 and a.status <> 'unpaid' then
    if c.used >= v_included and c.alert_hundred_at is null then
      update public.usage_counters
         set alert_hundred_at = now(),
             alert_eighty_at = coalesce(alert_eighty_at, now())
       where account_id = p_account and metric = p_metric and period_start = v_start;
      v_alert := 'hundred';
    elsif c.used * 100 >= v_included * 80 and c.alert_eighty_at is null and c.alert_hundred_at is null then
      update public.usage_counters
         set alert_eighty_at = now()
       where account_id = p_account and metric = p_metric and period_start = v_start;
      v_alert := 'eighty';
    end if;
  end if;

  if a.capped then
    select coalesce(sum(uc.quantity_remaining), 0) into v_credit
      from public.usage_credits uc
     where uc.account_id = p_account and uc.metric = p_metric and uc.expires_at > now();
  end if;

  return jsonb_build_object(
    'recorded', true,
    'remaining', case when a.capped then greatest(v_included - c.used, 0) + v_credit else null end,
    'alert', v_alert
  );
end;
$$;

-- Clears an alert that could not be sent, so the next recorded usage tries
-- again. Only the current period's flag is cleared.
create or replace function public.release_usage_alert(p_account uuid, p_metric text, p_alert text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_start timestamptz;
begin
  if p_alert not in ('eighty', 'hundred') then
    raise exception 'unknown usage alert %', p_alert using errcode = '22023';
  end if;
  select b.period_start into v_start from public.usage_period_bounds(p_account) b;
  if p_alert = 'hundred' then
    update public.usage_counters
       set alert_hundred_at = null
     where account_id = p_account and metric = p_metric and period_start = v_start;
  else
    update public.usage_counters
       set alert_eighty_at = null
     where account_id = p_account and metric = p_metric and period_start = v_start
       and alert_hundred_at is null;
  end if;
end;
$$;

-- ── 8. Widget turns ────────────────────────────────────────────────────────

-- Starts one visitor turn on a widget thread, before the model is called.
--   * An unknown, missing or foreign thread id starts a new thread (limited
--     per visitor IP per day per widget) and returns its id.
--   * A thread takes at most widget_thread_turn_cap visitor turns.
--   * Every widget_turns_per_conversation turns start a new billable
--     conversation, keyed <thread>:<n>. When a capped account has no
--     conversation left, a new conversation is refused with mode 'lead_form';
--     a conversation already under way can finish.
-- Returns { ok, mode, thread_id, new_thread, turn_index, conversation_key,
--   new_conversation, account_id, capped }. Usage is recorded separately,
-- with record_usage, once the reply succeeded.
create or replace function public.widget_begin_turn(p_tenant uuid, p_thread uuid, p_ip text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_per_conversation integer := public.platform_setting_int('widget_turns_per_conversation');
  v_turn_cap integer := public.platform_setting_int('widget_thread_turn_cap');
  v_threads_daily integer := public.platform_setting_int('widget_new_threads_per_ip_daily');
  v_account uuid;
  v_capped boolean := false;
  v_thread public.widget_threads%rowtype;
  v_new_thread boolean := false;
  v_turn integer;
  v_key text;
  v_new_conversation boolean;
  v_remaining bigint;
  v_limited boolean;
begin
  if v_per_conversation < 1 or v_turn_cap < 1 then
    raise exception 'widget turn settings must be 1 or more' using errcode = '22023';
  end if;
  if p_ip is null or btrim(p_ip) = '' then
    raise exception 'a widget turn needs the visitor IP' using errcode = '22023';
  end if;

  select t.billing_account_id into v_account from public.tenants t where t.id = p_tenant;
  if not found then
    raise exception 'tenant % does not exist', p_tenant using errcode = 'P0002';
  end if;
  if v_account is not null then
    select al.capped into v_capped from public.account_allowance(v_account) al;
  end if;

  if p_thread is not null then
    select * into v_thread
      from public.widget_threads wt
     where wt.id = p_thread and wt.tenant_id = p_tenant
     for update;
  end if;

  if v_thread.id is null then
    select r.exceeded into v_limited
      from public.check_rate_limit(
        'widget-thread:t:' || p_tenant::text || '|ip:' || p_ip, v_threads_daily, 86400) r;
    if v_limited then
      return jsonb_build_object('ok', false, 'mode', 'thread_limit', 'thread_id', null,
        'account_id', v_account, 'capped', v_capped);
    end if;
    insert into public.widget_threads (tenant_id) values (p_tenant) returning * into v_thread;
    v_new_thread := true;
  end if;

  v_turn := v_thread.visitor_turns + 1;
  if v_turn > v_turn_cap then
    return jsonb_build_object('ok', false, 'mode', 'thread_cap', 'thread_id', v_thread.id,
      'account_id', v_account, 'capped', v_capped);
  end if;

  v_key := v_thread.id::text || ':' || ((v_turn - 1) / v_per_conversation)::text;
  v_new_conversation := (v_turn - 1) % v_per_conversation = 0;

  if v_new_conversation and v_capped
     and not exists (
       select 1 from public.metered_conversations mc
        where mc.account_id = v_account and mc.conversation_key = v_key
     ) then
    v_remaining := (public.get_usage_state(v_account) #>> '{metrics,conversation,remaining}')::bigint;
    if v_remaining <= 0 then
      return jsonb_build_object('ok', false, 'mode', 'lead_form', 'thread_id', v_thread.id,
        'new_thread', v_new_thread, 'account_id', v_account, 'capped', v_capped);
    end if;
  end if;

  update public.widget_threads
     set visitor_turns = v_turn, last_turn_at = now()
   where id = v_thread.id;

  return jsonb_build_object(
    'ok', true,
    'mode', 'chat',
    'thread_id', v_thread.id,
    'new_thread', v_new_thread,
    'turn_index', v_turn,
    'conversation_key', v_key,
    'new_conversation', v_new_conversation,
    'account_id', v_account,
    'capped', v_capped
  );
end;
$$;

-- ── 9. Function privileges: server only ────────────────────────────────────

revoke execute on function public.platform_setting_int(text) from public, anon, authenticated;
revoke execute on function public.usage_period_bounds(uuid) from public, anon, authenticated;
revoke execute on function public.account_allowance(uuid) from public, anon, authenticated;
revoke execute on function public.get_usage_state(uuid) from public, anon, authenticated;
revoke execute on function public.record_usage(uuid, uuid, text, bigint, text) from public, anon, authenticated;
revoke execute on function public.release_usage_alert(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.widget_begin_turn(uuid, uuid, text) from public, anon, authenticated;

grant execute on function public.platform_setting_int(text) to service_role;
grant execute on function public.usage_period_bounds(uuid) to service_role;
grant execute on function public.account_allowance(uuid) to service_role;
grant execute on function public.get_usage_state(uuid) to service_role;
grant execute on function public.record_usage(uuid, uuid, text, bigint, text) to service_role;
grant execute on function public.release_usage_alert(uuid, text, text) to service_role;
grant execute on function public.widget_begin_turn(uuid, uuid, text) to service_role;
