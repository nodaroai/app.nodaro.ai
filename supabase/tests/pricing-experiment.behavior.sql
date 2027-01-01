-- A buyer first seen as a guest, then signed in. Nothing here survives the test.
\set ON_ERROR_STOP on
begin;
do $$
declare
  buyer uuid := gen_random_uuid();
  recent uuid := gen_random_uuid();
  older uuid := gen_random_uuid();
  member uuid := gen_random_uuid();
  staff uuid := gen_random_uuid();
  result jsonb;
begin
  insert into auth.users(id,email,raw_user_meta_data,aud,role)
    values (buyer,buyer::text || '@example.invalid','{}','authenticated','authenticated');
  if public.pricing_choice('pricing-proof',null,0)->>'variant' is distinct from 'A' then
    raise exception 'Off must be A';
  end if;
  insert into public.pricing_rollouts(runtime_env,revision,b_percent,subscriber_pack)
    values ('pricing-proof',1,50,true);
  result := public.pricing_choice('pricing-proof',buyer,49);
  if result is distinct from '{"variant":"B","revision":1,"pack":false}'::jsonb
      or public.pricing_choice('pricing-proof',buyer,98) is distinct from result then
    raise exception 'Account assignment or pack eligibility failed';
  end if;
  insert into public.pricing_observations(runtime_env,revision,variant,participant,user_id,step)
    values ('pricing-proof',1,'B',gen_random_uuid(),buyer,'shown'),
           ('pricing-proof',1,'B',buyer,buyer,'shown'),
           ('pricing-proof',1,'B',buyer,buyer,'upgrade');
  insert into public.transactions(user_id,stripe_transaction_id,type,amount_usd,credits_granted,status)
    values (buyer,'in_proof','subscription',12,4500,'completed'),
           (buyer,'pi_proof','topup',10,3000,'completed'),
           (buyer,'re_proof','refund',5,-1500,'completed'),
           (buyer,'cs_test_proof','topup',25,8000,'completed');
  result := public.pricing_report('pricing-proof',1);
  if not (result @> '{"B":{"visitors":1,"newSubscribers":1,"topUps":1,"revenue":17,"steps":{"upgrade":1}}}') then
    raise exception 'Bad pricing totals %', result;
  end if;
  if not (result @> '{"B":{"viewers":{"guests":1,"newAccounts":0,"existingAccounts":0,"subscribers":0}}}') then
    raise exception 'A linked guest must still count once as a guest %', result;
  end if;
  insert into auth.users(id,email,raw_user_meta_data,aud,role)
    select id,id::text || '@example.invalid','{}','authenticated','authenticated'
    from unnest(array[recent,older,member,staff]) as u(id);
  update public.profiles set created_at=now()-interval '24 hours' where id=recent;
  update public.profiles set created_at=now()-interval '25 hours' where id=older;
  update public.profiles set role='admin' where id=staff;
  insert into public.subscriptions(user_id,tier,status,stripe_subscription_id,current_period_start,current_period_end)
    values(member,'pro','active','sub_viewer_proof',now(),now()+interval '1 month');
  insert into public.pricing_observations(runtime_env,revision,variant,participant,user_id,step)
    select 'pricing-proof',1,'A',id,id,'shown' from unnest(array[recent,older,member,staff]) as u(id);
  update public.subscriptions set status='canceled' where user_id=member;
  result := public.pricing_report('pricing-proof',1);
  if not (result @> '{"A":{"visitors":3,"viewers":{"guests":0,"newAccounts":1,"existingAccounts":1,"subscribers":1}}}') then
    raise exception 'Expected three non-admin viewers grouped as of first view %', result;
  end if;
  -- Repeat the same opening after membership ends, as the existing API does.
  insert into public.pricing_observations(runtime_env,revision,variant,participant,user_id,step,at)
    values ('pricing-proof',1,'A',member,member,'shown',now()+interval '1 hour')
    on conflict(runtime_env,revision,participant,step) do nothing;
  if (select array_agg(subscriber_at_view order by at) from public.pricing_history
      where runtime_env='pricing-proof' and participant=member)
      is distinct from array[true,false] then
    raise exception 'A return visit needs its own membership snapshot';
  end if;
  delete from public.pricing_observations where participant=member;
  if exists(select from public.pricing_history where participant=member) then
    raise exception 'Revisits must follow deletion';
  end if;
  raise notice 'ALL BEHAVIOR ASSERTIONS PASSED';
end $$;
rollback;
