-- Freeze paid membership at display time. A purchase, renewal or cancellation
-- later in the split must not reclassify the original viewer.
alter table public.pricing_observations add column if not exists subscriber_at_view boolean;

-- Historical impressions predate the snapshot. Match the period covering the view.
update public.pricing_observations e set subscriber_at_view=true
where e.subscriber_at_view is null and e.step='shown' and e.participant=e.user_id and exists (
  select 1 from public.subscriptions s where s.user_id=e.user_id
    and s.stripe_subscription_id is not null and s.status='active'
    and s.current_period_start<=e.at and s.current_period_end>e.at
);

update public.pricing_observations set subscriber_at_view=false where subscriber_at_view is null;
alter table public.pricing_observations alter column subscriber_at_view set default false,
  alter column subscriber_at_view set not null;

create or replace function public.pricing_view_membership() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.subscriber_at_view := exists (
    select 1 from public.subscriptions s where s.user_id=new.user_id
      and s.stripe_subscription_id is not null and s.status='active'
      and s.current_period_end>new.at
  );
  return new;
end $$;
revoke all on function public.pricing_view_membership() from public, anon, authenticated;
create or replace trigger pricing_view_membership before insert on public.pricing_observations
  for each row when (new.step='shown' and new.user_id is not null)
  execute function public.pricing_view_membership();

create or replace function public.pricing_report(p_env text,p_revision integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
with e as (
  select * from public.pricing_observations where runtime_env=p_env and revision=p_revision
), audience as (
  select variant,coalesce(user_id,participant) as person,user_id,min(at) as seen,
    -- Linking a guest fills user_id but leaves the original participant unchanged.
    (array_agg(case
      when e.participant is distinct from e.user_id then 'guest'
      when e.subscriber_at_view then 'subscriber'
      when p.created_at between e.at - interval '24 hours' and e.at then 'new'
      else 'existing' end order by e.at, e.participant is distinct from e.user_id desc))[1] as kind
  from e left join public.profiles p on p.id=e.user_id where step='shown'
    and coalesce(p.role::text,'') not in ('admin','super_admin')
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
  'viewers',(select jsonb_build_object(
    'guests',count(*) filter(where kind='guest'),
    'newAccounts',count(*) filter(where kind='new'),
    'existingAccounts',count(*) filter(where kind='existing'),
    'subscribers',count(*) filter(where kind='subscriber')
  ) from audience where variant=v.variant),
  'steps',(select jsonb_object_agg(step,n) from (
    select e.step,count(distinct e.user_id) n from e join audience a on a.variant=e.variant and a.user_id=e.user_id
    where e.variant=v.variant and e.at>=a.seen and e.at<a.seen+interval '7 days' group by e.step
  ) s)
)), '{}'::jsonb) from (
 select variant,count(*) visitors,count(*) filter(where subscribed) subscribed,count(*) filter(where topped) topped,sum(revenue) revenue
 from totals group by variant
) v
$$;
