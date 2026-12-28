-- Separate rollout histories even where staging and production share a database.
create table if not exists public.pricing_rollouts (
  runtime_env text not null, revision integer not null check (revision > 0),
  b_percent smallint not null check (b_percent between 0 and 100),
  subscriber_pack boolean not null, changed_at timestamptz not null default now(),
  changed_by uuid references auth.users(id) on delete set null,
  primary key (runtime_env, revision)
);
create table if not exists public.pricing_assignments (
  runtime_env text not null, user_id uuid not null references auth.users(id) on delete cascade,
  bucket smallint not null check (bucket between 0 and 99),
  primary key (runtime_env,user_id)
);
create table if not exists public.pricing_observations (
  runtime_env text not null, revision integer not null, variant text not null check (variant in ('A','B')),
  participant uuid not null, user_id uuid references auth.users(id) on delete cascade,
  step text not null check (step in ('shown','checkout','mounted','fallback','closed','failed','upgrade','declined')),
  at timestamptz not null default now(),
  primary key (runtime_env,revision,participant,step)
);
create index if not exists pricing_observations_accounts on public.pricing_observations(runtime_env,revision,user_id) where user_id is not null;
alter table public.pricing_rollouts enable row level security;
alter table public.pricing_assignments enable row level security;
alter table public.pricing_observations enable row level security;
revoke all on public.pricing_rollouts, public.pricing_assignments, public.pricing_observations from public, anon, authenticated;
grant select, insert on public.pricing_rollouts to service_role;
grant select, insert on public.pricing_assignments to service_role;
grant select, insert, update on public.pricing_observations to service_role;

-- One stable random percentile per account. Concurrent first visits agree on the first insert.
create or replace function public.pricing_choice(p_env text, p_user uuid, p_bucket integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  cfg public.pricing_rollouts%rowtype;
  slot integer := p_bucket;
  eligible boolean := false;
begin
  select * into cfg from public.pricing_rollouts where runtime_env=p_env order by revision desc limit 1;
  if p_user is not null then
    select bucket into slot from public.pricing_assignments where runtime_env=p_env and user_id=p_user;
    if not found then
      insert into public.pricing_assignments values (p_env,p_user,p_bucket) on conflict do nothing;
      select bucket into strict slot from public.pricing_assignments where runtime_env=p_env and user_id=p_user;
    end if;
    if cfg.subscriber_pack then
      select exists(select 1 from public.subscriptions where user_id=p_user and status='active'
        and current_period_end>now() and stripe_subscription_id is not null) into eligible;
    end if;
  end if;
  return jsonb_build_object('revision',coalesce(cfg.revision,0),'variant',case when slot < coalesce(cfg.b_percent,0) then 'B' else 'A' end,'pack',eligible);
end $$;

-- A single visitor can sign in after seeing the page. Link only that visitor's anonymous impression.
create or replace function public.pricing_report(p_env text,p_revision integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
with e as (
  select * from public.pricing_observations where runtime_env=p_env and revision=p_revision
), audience as (
  select variant,coalesce(user_id,participant) as person,user_id,min(at) as seen
  from e where step='shown'
    and not exists (select 1 from public.profiles p where p.id=e.user_id and p.role in ('admin','super_admin'))
  group by 1,2,3
), totals as (
  select a.variant,a.person, bool_or(t.type='topup') as topped,
    bool_or(t.type='subscription' and not exists (
      select 1 from public.transactions prior where prior.user_id=t.user_id and prior.type='subscription'
        and prior.stripe_transaction_id !~ '^(cs_test_|test_|fake_)' and prior.status='completed' and prior.amount_usd>0 and prior.created_at<t.created_at
    )) as subscribed, coalesce(sum(case when t.type='refund' then -abs(t.amount_usd) else t.amount_usd end),0) as revenue
  from audience a left join public.transactions t on t.user_id=a.user_id and t.status='completed'
    and t.stripe_transaction_id !~ '^(cs_test_|test_|fake_)'
    and t.created_at>=a.seen and t.created_at<a.seen+interval '7 days'
    and t.created_at<coalesce((select changed_at from public.pricing_rollouts where runtime_env=p_env and revision=p_revision+1),'infinity')
    and t.type in ('topup','subscription','refund') and t.amount_usd<>0
  group by 1,2
)
select coalesce(jsonb_object_agg(v.variant,jsonb_build_object(
  'visitors',v.visitors,'newSubscribers',v.subscribed,'topUps',v.topped,'revenue',v.revenue,
  'steps',(select jsonb_object_agg(step,n) from (
    select e.step,count(distinct e.user_id) n from e join audience a on a.variant=e.variant and a.user_id=e.user_id
    where e.variant=v.variant and e.at>=a.seen and e.at<a.seen+interval '7 days' group by e.step
  ) s)
)), '{}'::jsonb) from (
 select variant,count(*) visitors,count(*) filter(where subscribed) subscribed,count(*) filter(where topped) topped,sum(revenue) revenue
 from totals group by variant
) v
$$;
revoke all on function public.pricing_choice(text,uuid,integer), public.pricing_report(text,integer) from public, anon, authenticated;
grant execute on function public.pricing_choice(text,uuid,integer), public.pricing_report(text,integer) to service_role;
