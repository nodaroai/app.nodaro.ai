-- A buyer first seen as a guest, then signed in. Nothing here survives the test.
\set ON_ERROR_STOP on
begin;
do $$
declare
  buyer uuid := gen_random_uuid();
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
  raise notice 'ALL BEHAVIOR ASSERTIONS PASSED';
end $$;
rollback;
