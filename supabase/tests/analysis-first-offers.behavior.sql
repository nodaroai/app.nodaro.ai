BEGIN;
DO $test$
DECLARE
  u uuid := gen_random_uuid();
  v_analysis_job uuid := gen_random_uuid();
  another uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users(id,email) VALUES (u,u::text||'@example.com');
  UPDATE public.profiles SET subscription_credits=100,topup_credits=0,lifetime_topup_credits=0,
    tier='free',subscription_tier='free',free_grant_state='granted' WHERE id=u;
  INSERT INTO public.jobs(id,user_id,status,job_type,input_data) VALUES
    (v_analysis_job,u,'pending','video-analysis','{"type":"video-analysis","llmModel":"smart"}'),
    (another,u,'pending','video-analysis','{"type":"video-analysis","llmModel":"smart"}'),
    (draft,u,'pending','llm-structured','{"type":"llm-structured","schemaName":"video_prompts","resolvedModel":"claude-opus-5.5"}');
  ASSERT public.claim_analysis_offer(u,draft,40,v_analysis_job) IS NULL, 'unfinished v_analysis_job';
  ASSERT public.claim_analysis_offer(u,v_analysis_job,799,NULL)=100, 'shortfall only';
  ASSERT public.claim_analysis_offer(u,another,299,NULL) IS NULL, 'no parallel use';
  UPDATE public.jobs SET status='failed' WHERE id=v_analysis_job;
  ASSERT public.claim_analysis_offer(u,another,800,NULL)=800, 'exclusive ceiling';
  UPDATE public.jobs SET status='completed' WHERE id=another;
  ASSERT public.analysis_offers(u)->>'smartCeiling' IS NULL, 'first use consumed';
  UPDATE public.profiles SET lifetime_topup_credits=1000 WHERE id=u;
  ASSERT public.claim_analysis_offer(u,draft,40,another)=0, 'paid account gets free prompt';
  ASSERT public.claim_analysis_offer(u,draft,40,another) IS NULL, 'only once';
  UPDATE public.jobs SET status='completed' WHERE id=draft;
  DELETE FROM public.jobs WHERE id=draft;
  ASSERT public.analysis_offers(u)->>'freePrompt'='false', 'history deletion does not reset offer';
  ASSERT NOT has_function_privilege('authenticated','public.claim_analysis_offer(uuid,uuid,integer,uuid)','EXECUTE');
  RAISE NOTICE 'ok personal offers, eligibility, reuse and history';
  RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED';
END $test$;
ROLLBACK;
