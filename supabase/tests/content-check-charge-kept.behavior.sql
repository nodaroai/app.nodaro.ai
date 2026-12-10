-- A result the content check blocks keeps its charge (migration 940, decided
-- 2026-12-09): a failed job carrying the mark is settled as its completion
-- would have been (a managed hold at its ready checkpoint, a routed one from
-- its own commit), once; nothing refunds it on a guess; a deliberate refund
-- always wins; every job without the mark settles exactly as before; the mark
-- is the server's alone.
BEGIN;
INSERT INTO auth.users(id,email) VALUES('00000000-0000-4000-8000-00000000c935','kept-charge@example.test');
UPDATE public.profiles SET subscription_credits=1000,topup_credits=0,daily_spent_credits=0,lifetime_topup_credits=1
 WHERE id='00000000-0000-4000-8000-00000000c935';
INSERT INTO public.jobs(id,user_id,status)
 SELECT ('00000000-0000-4000-8000-0000000093'||lpad(i::text,2,'0'))::uuid,'00000000-0000-4000-8000-00000000c935','processing'
 FROM generate_series(10,22) i;
CREATE FUNCTION pg_temp.job(j integer) RETURNS uuid LANGUAGE sql AS $$
 SELECT ('00000000-0000-4000-8000-0000000093'||lpad(j::text,2,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.reserve_managed(j integer) RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE r jsonb; BEGIN
 r:=public.reserve_job_credits('00000000-0000-4000-8000-00000000c935',100,pg_temp.job(j),'test-render');
 RETURN (r->>'usageLogId')::uuid;
END $$;
CREATE FUNCTION pg_temp.reserve_plain(j integer) RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE u uuid; BEGIN
 u:=public.reserve_credits('00000000-0000-4000-8000-00000000c935',100,pg_temp.job(j),'test-render');
 UPDATE public.jobs SET usage_log_id=u WHERE id=pg_temp.job(j);
 RETURN u;
END $$;
CREATE FUNCTION pg_temp.cp(j integer,a integer,ready boolean) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.checkpoint_job_settlement(pg_temp.job(j),'00000000-0000-4000-8000-00000000c935',
 (SELECT usage_log_id FROM public.jobs WHERE id=pg_temp.job(j)),1,a,ready,repeat('c',64),0.25)
$$;
-- The block's own compare-and-set: failed, with or without the mark.
CREATE FUNCTION pg_temp.block(j integer,kept boolean) RETURNS void LANGUAGE sql AS $$
 UPDATE public.jobs SET status='failed',completed_at=now(),billing_charged_block=kept,
   charged_block_replay=CASE WHEN kept THEN '{}'::jsonb ELSE NULL END
 WHERE id=pg_temp.job(j)
$$;
CREATE FUNCTION pg_temp.balance() RETURNS integer LANGUAGE sql AS $$
 SELECT subscription_credits FROM public.profiles WHERE id='00000000-0000-4000-8000-00000000c935'
$$;
CREATE FUNCTION pg_temp.refused(statement text,prefix text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE statement;
 EXCEPTION WHEN OTHERS THEN IF position(prefix IN SQLERRM)=1 THEN RETURN; END IF; RAISE; END;
 RAISE EXCEPTION 'ASSERT FAIL: expected refusal %',prefix;
END $$;

-- The mark is the server's alone: no client role reads or writes it, and none may insert a marked row.
DO $$ DECLARE r text; c text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
   FOREACH c IN ARRAY ARRAY['billing_charged_block','charged_block_replay'] LOOP
     IF has_column_privilege(r,'public.jobs',c,'SELECT') OR has_column_privilege(r,'public.jobs',c,'UPDATE') THEN
       RAISE EXCEPTION 'ASSERT FAIL: % can read or write jobs.%',r,c;
     END IF;
   END LOOP;
 END LOOP;
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='jobs' AND policyname='Server marks a kept charge'
     AND permissive='RESTRICTIVE' AND cmd='INSERT') THEN
   RAISE EXCEPTION 'ASSERT FAIL: no restrictive insert policy for the mark';
 END IF;
 IF (SELECT billing_charged_block FROM public.jobs WHERE id=pg_temp.job(10)) IS DISTINCT FROM false THEN
   RAISE EXCEPTION 'ASSERT FAIL: a job is not unmarked by default';
 END IF;
 RAISE NOTICE 'ok the mark is server-only and false by default';
END $$;

-- A kept charge still open is tried again (decided 2026-12-10): its record keeps when it is next due,
-- how many times it was tried and why it stayed open; a fixed code, never a text; server-only; and the
-- sweep's read is the partial index of open blocks, never the whole history.
DO $$ DECLARE r text; c text; k uuid; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
   FOREACH c IN ARRAY ARRAY['charge_retry_at','charge_attempts','charge_retry_reason'] LOOP
     IF has_column_privilege(r,'public.content_checks',c,'SELECT') OR has_column_privilege(r,'public.content_checks',c,'UPDATE')
       OR has_column_privilege(r,'public.content_checks',c,'INSERT') THEN
       RAISE EXCEPTION 'ASSERT FAIL: % can read or write content_checks.%',r,c;
     END IF;
   END LOOP;
 END LOOP;
 INSERT INTO public.content_checks(runtime_env,job_id,hook,supplier,mode,decision)
   VALUES ('test',pg_temp.job(10),'result','fal','enforce','blocked') RETURNING id INTO k;
 IF (SELECT charge_attempts FROM public.content_checks WHERE id=k) IS DISTINCT FROM 0
   OR (SELECT charge_retry_at FROM public.content_checks WHERE id=k) IS NOT NULL THEN
   RAISE EXCEPTION 'ASSERT FAIL: a new record is not untried';
 END IF;
 UPDATE public.content_checks SET charge_retry_at=now(),charge_attempts=3,charge_retry_reason='routed_pending' WHERE id=k;
 PERFORM pg_temp.refused(format('UPDATE public.content_checks SET charge_retry_reason=%L WHERE id=%L','a free text',k),'new row for relation "content_checks" violates check constraint');
 PERFORM pg_temp.refused(format('UPDATE public.content_checks SET charge_attempts=-1 WHERE id=%L',k),'new row for relation "content_checks" violates check constraint');
 UPDATE public.content_checks SET charge_retry_reason='refund_not_landed' WHERE id=k;
 IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='content_checks' AND indexname='content_checks_open_kept_charge'
     AND indexdef LIKE '%WHERE%charge_kept IS NULL%') THEN
   RAISE EXCEPTION 'ASSERT FAIL: no partial index of the open kept charges';
 END IF;
 DELETE FROM public.content_checks WHERE id=k;
 RAISE NOTICE 'ok an open kept charge keeps when it is next tried, how often, and why, server-only';
END $$;

-- History never reads as open kept charges (940's backfill, content_check_close_unmarked_blocks): an
-- enforce result block whose record is open and whose job carries no mark is closed as not kept; a
-- kept charge's record (its job marked, refunded or not) is never closed by it; a record that is not an
-- enforce result block is left alone; a second run closes nothing; no client role may run it.
DO $$ DECLARE unmarked uuid; marked uuid; refunded uuid; jobless uuid; recorded uuid; n integer; BEGIN
 INSERT INTO public.jobs(id,user_id,status,billing_charged_block,charged_block_replay,billing_force_refund) VALUES
   ('00000000-0000-4000-8000-000000009323','00000000-0000-4000-8000-00000000c935','processing',false,NULL,false),
   ('00000000-0000-4000-8000-000000009324','00000000-0000-4000-8000-00000000c935','processing',true,'{}',false),
   ('00000000-0000-4000-8000-000000009325','00000000-0000-4000-8000-00000000c935','processing',true,'{}',true);
 INSERT INTO public.content_checks(runtime_env,job_id,hook,supplier,mode,decision)
   VALUES ('test','00000000-0000-4000-8000-000000009323','result','fal','enforce','blocked') RETURNING id INTO unmarked;
 INSERT INTO public.content_checks(runtime_env,job_id,hook,supplier,mode,decision)
   VALUES ('test','00000000-0000-4000-8000-000000009324','result','fal','enforce','blocked') RETURNING id INTO marked;
 INSERT INTO public.content_checks(runtime_env,job_id,hook,supplier,mode,decision)
   VALUES ('test','00000000-0000-4000-8000-000000009325','result','fal','enforce','blocked') RETURNING id INTO refunded;
 INSERT INTO public.content_checks(runtime_env,job_id,hook,supplier,mode,decision)
   VALUES ('test',NULL,'result','fal','enforce','blocked') RETURNING id INTO jobless;
 INSERT INTO public.content_checks(runtime_env,job_id,hook,supplier,mode,decision)
   VALUES ('test','00000000-0000-4000-8000-000000009323','result','fal','record','would_block') RETURNING id INTO recorded;
 n := public.content_check_close_unmarked_blocks();
 IF n < 2
   OR (SELECT charge_kept FROM public.content_checks WHERE id=unmarked) IS DISTINCT FROM false
   OR (SELECT charge_kept FROM public.content_checks WHERE id=jobless) IS DISTINCT FROM false
   OR (SELECT charge_kept FROM public.content_checks WHERE id=marked) IS NOT NULL
   OR (SELECT charge_kept FROM public.content_checks WHERE id=refunded) IS NOT NULL
   OR (SELECT charge_kept FROM public.content_checks WHERE id=recorded) IS NOT NULL
 THEN RAISE EXCEPTION 'ASSERT FAIL: the history backfill closed % rows, or the wrong ones',n; END IF;
 IF public.content_check_close_unmarked_blocks() <> 0 THEN RAISE EXCEPTION 'ASSERT FAIL: a second backfill closed something'; END IF;
 IF has_function_privilege('anon','public.content_check_close_unmarked_blocks()','EXECUTE')
   OR has_function_privilege('authenticated','public.content_check_close_unmarked_blocks()','EXECUTE')
   OR NOT has_function_privilege('service_role','public.content_check_close_unmarked_blocks()','EXECUTE')
 THEN RAISE EXCEPTION 'ASSERT FAIL: the backfill is not the service role''s alone'; END IF;
 DELETE FROM public.content_checks WHERE id IN (unmarked,marked,refunded,jobless,recorded);
 RAISE NOTICE 'ok the history backfill closes only unmarked blocks, once, and is the service role''s alone';
END $$;

SET LOCAL ROLE service_role;

-- A managed hold with its ready charge: kept at that checkpoint, once; a later
-- failure path's refund or settle at 0 moves nothing.
DO $$ DECLARE u uuid; r jsonb; BEGIN
 u:=pg_temp.reserve_managed(10); PERFORM pg_temp.cp(10,40,true);
 IF pg_temp.balance()<>900 THEN RAISE EXCEPTION 'ASSERT FAIL: hold not taken'; END IF;
 PERFORM pg_temp.block(10,true);
 r:=public.settle_checkpointed_job_reservation(u);
 IF r->'settlement'->>'actualCredits'<>'40' OR (SELECT status FROM public.usage_logs WHERE id=u)<>'committed'
   OR pg_temp.balance()<>960 OR (SELECT credits_actual FROM public.jobs WHERE id=pg_temp.job(10))<>40
 THEN RAISE EXCEPTION 'ASSERT FAIL: kept managed charge %',r; END IF;
 r:=public.settle_checkpointed_job_reservation(u);
 IF r->'settlement'->>'replayed'<>'true' OR pg_temp.balance()<>960 THEN RAISE EXCEPTION 'ASSERT FAIL: kept managed charge replay'; END IF;
 -- A plugin's own failure settle, and a plain refund, after the keep: no money moves.
 PERFORM pg_temp.refused(format($s$SELECT public.settle_job_reservation(%L,'00000000-0000-4000-8000-00000000c935',%L,'failed',0,repeat('d',64))$s$,pg_temp.job(10),u),'JOB_SETTLEMENT_CONFLICT:');
 PERFORM public.refund_credits(u);
 IF pg_temp.balance()<>960 OR (SELECT status FROM public.usage_logs WHERE id=u)<>'committed'
 THEN RAISE EXCEPTION 'ASSERT FAIL: a kept charge was refunded'; END IF;
 RAISE NOTICE 'ok a managed kept charge settles at its ready checkpoint, once, and is never refunded after';
END $$;

-- The crash window: marked and failed, not yet settled. A failure path's settle at 0 is refused (nothing
-- refunded on a guess) and so is any other figure; the keep then lands at the checkpoint.
DO $$ DECLARE u uuid; r jsonb; BEGIN
 u:=pg_temp.reserve_managed(11); PERFORM pg_temp.cp(11,30,true);
 PERFORM pg_temp.block(11,true);
 PERFORM pg_temp.refused(format($s$SELECT public.settle_job_reservation(%L,'00000000-0000-4000-8000-00000000c935',%L,'failed',0,repeat('d',64))$s$,pg_temp.job(11),u),'JOB_SETTLEMENT_CONFLICT:');
 PERFORM pg_temp.refused(format($s$SELECT public.settle_job_reservation(%L,'00000000-0000-4000-8000-00000000c935',%L,'failed',100,repeat('d',64))$s$,pg_temp.job(11),u),'JOB_SETTLEMENT_CONFLICT:');
 IF (SELECT status FROM public.usage_logs WHERE id=u)<>'reserved' THEN RAISE EXCEPTION 'ASSERT FAIL: a refused settle moved the hold'; END IF;
 r:=public.settle_checkpointed_job_reservation(u);
 IF r->'settlement'->>'actualCredits'<>'30' OR (SELECT status FROM public.usage_logs WHERE id=u)<>'committed'
 THEN RAISE EXCEPTION 'ASSERT FAIL: the keep after the crash window %',r; END IF;
 RAISE NOTICE 'ok in the crash window a kept hold is never settled at 0 or above its checkpoint';
END $$;

-- Marked with no ready charge (a keep the gate never plans): left open, never refunded on a guess.
DO $$ DECLARE u uuid; r jsonb; b integer; BEGIN
 u:=pg_temp.reserve_managed(12); PERFORM pg_temp.cp(12,20,false);
 b:=pg_temp.balance();
 PERFORM pg_temp.block(12,true);
 r:=public.settle_checkpointed_job_reservation(u);
 IF r->>'deferred'<>'true' OR (SELECT status FROM public.usage_logs WHERE id=u)<>'reserved' OR pg_temp.balance()<>b
 THEN RAISE EXCEPTION 'ASSERT FAIL: an unready kept hold was settled %',r; END IF;
 RAISE NOTICE 'ok a kept hold without a ready charge stays open';
END $$;

-- A deliberate refund (a run's release) wins over the mark.
DO $$ DECLARE u uuid; r jsonb; b integer; BEGIN
 u:=pg_temp.reserve_managed(13); PERFORM pg_temp.cp(13,40,true);
 b:=pg_temp.balance();
 PERFORM pg_temp.block(13,true);
 UPDATE public.jobs SET billing_force_refund=true WHERE id=pg_temp.job(13);
 r:=public.settle_checkpointed_job_reservation(u);
 IF r->'settlement'->>'actualCredits'<>'0' OR (SELECT status FROM public.usage_logs WHERE id=u)<>'refunded' OR pg_temp.balance()<>b+100
 THEN RAISE EXCEPTION 'ASSERT FAIL: a deliberate refund lost to the mark %',r; END IF;
 RAISE NOTICE 'ok a deliberate refund wins over the mark';
END $$;

-- Without the mark nothing changes: a failed job with a ready charge settles at 0, and 392 still refuses
-- any other figure for a failed job.
DO $$ DECLARE u uuid; r jsonb; b integer; BEGIN
 u:=pg_temp.reserve_managed(14); PERFORM pg_temp.cp(14,40,true);
 b:=pg_temp.balance();
 PERFORM pg_temp.block(14,false);
 PERFORM pg_temp.refused(format($s$SELECT public.settle_job_reservation(%L,'00000000-0000-4000-8000-00000000c935',%L,'failed',40,repeat('d',64))$s$,pg_temp.job(14),u),'JOB_SETTLEMENT_INVALID:');
 r:=public.settle_checkpointed_job_reservation(u);
 IF r->'settlement'->>'actualCredits'<>'0' OR (SELECT status FROM public.usage_logs WHERE id=u)<>'refunded' OR pg_temp.balance()<>b+100
 THEN RAISE EXCEPTION 'ASSERT FAIL: an unmarked failure was charged %',r; END IF;
 RAISE NOTICE 'ok an unmarked failure is refunded in full, as before';
END $$;

-- 392's validation for every row without the mark, in its order and with its code, before any lock: a
-- failed settle with a charge names no job, a job of another user, or an unmarked job — INVALID each time.
DO $$ DECLARE u uuid; BEGIN
 u:=pg_temp.reserve_managed(20); PERFORM pg_temp.cp(20,40,true);
 PERFORM pg_temp.refused(format($s$SELECT public.settle_job_reservation('00000000-0000-4000-8000-0000000093ff','00000000-0000-4000-8000-00000000c935',%L,'failed',40,repeat('d',64))$s$,u),'JOB_SETTLEMENT_INVALID:');
 PERFORM pg_temp.refused(format($s$SELECT public.settle_job_reservation(%L,'00000000-0000-4000-8000-0000000093fe',%L,'failed',40,repeat('d',64))$s$,pg_temp.job(20),u),'JOB_SETTLEMENT_INVALID:');
 PERFORM pg_temp.block(20,false);
 PERFORM pg_temp.refused(format($s$SELECT public.settle_job_reservation(%L,'00000000-0000-4000-8000-00000000c935',%L,'failed',40,repeat('d',64))$s$,pg_temp.job(20),u),'JOB_SETTLEMENT_INVALID:');
 -- The same marked job, settled at its checkpoint by another caller with the wrong owner: the row's own guard.
 UPDATE public.jobs SET billing_charged_block=true WHERE id=pg_temp.job(20);
 PERFORM pg_temp.refused(format($s$SELECT public.settle_job_reservation(%L,'00000000-0000-4000-8000-0000000093fe',%L,'failed',40,repeat('d',64))$s$,pg_temp.job(20),u),'JOB_SETTLEMENT_CONFLICT:');
 IF (SELECT status FROM public.usage_logs WHERE id=u)<>'reserved' THEN RAISE EXCEPTION 'ASSERT FAIL: a refused settle moved the hold'; END IF;
 RAISE NOTICE 'ok an unmarked failed settle with a charge is refused as 392 refused it';
END $$;

-- A plain reservation of a kept block: the completion's own commit charges it once; a refund after it, or
-- a second commit, moves nothing.
DO $$ DECLARE u uuid; b integer; BEGIN
 u:=pg_temp.reserve_plain(15);
 b:=pg_temp.balance();
 PERFORM pg_temp.block(15,true);
 PERFORM public.commit_credits(u,60);
 IF (SELECT status FROM public.usage_logs WHERE id=u)<>'committed' OR pg_temp.balance()<>b+40
 THEN RAISE EXCEPTION 'ASSERT FAIL: the kept commit'; END IF;
 PERFORM public.refund_credits(u);
 PERFORM pg_temp.refused(format('SELECT public.commit_credits(%L,60)',u),'Usage log not found');
 IF (SELECT status FROM public.usage_logs WHERE id=u)<>'committed' OR pg_temp.balance()<>b+40
 THEN RAISE EXCEPTION 'ASSERT FAIL: a kept commit moved twice'; END IF;
 RAISE NOTICE 'ok a plain kept charge commits once and is never refunded after';
END $$;

-- The routed commit: a kept block is charged as a delivered job, once; an unmarked failure and a deliberate
-- refund are refused, as an undelivered job always was.
DO $$ DECLARE u uuid; r jsonb; again jsonb; b integer; BEGIN
 u:=pg_temp.reserve_plain(16);
 b:=pg_temp.balance();
 PERFORM pg_temp.block(16,false);
 PERFORM pg_temp.refused(format('SELECT public.commit_video_route_credits(%L,%L,30)',u,pg_temp.job(16)),'Routed credits require a delivered job and its reservation');
 UPDATE public.jobs SET billing_charged_block=true,billing_force_refund=true WHERE id=pg_temp.job(16);
 PERFORM pg_temp.refused(format('SELECT public.commit_video_route_credits(%L,%L,30)',u,pg_temp.job(16)),'Routed credits require a delivered job and its reservation');
 UPDATE public.jobs SET billing_force_refund=false WHERE id=pg_temp.job(16);
 r:=public.commit_video_route_credits(u,pg_temp.job(16),30);
 again:=public.commit_video_route_credits(u,pg_temp.job(16),30);
 IF r->>'charged'<>'30' OR again IS DISTINCT FROM r OR pg_temp.balance()<>b+70
   OR (SELECT status FROM public.usage_logs WHERE id=u)<>'committed'
 THEN RAISE EXCEPTION 'ASSERT FAIL: the routed kept charge % %',r,again; END IF;
 RAISE NOTICE 'ok a routed kept charge is committed once from its own figure';
END $$;

-- A routed kept block records its delivered add-ons on its route ledger as a completion does; an
-- unmarked failure records none (its routed charge then matches the completion's).
DO $$ DECLARE env text := 'test'; BEGIN
 INSERT INTO public.video_route_ledger(job_id,env,kind) VALUES (pg_temp.job(18),env,'start'),(pg_temp.job(19),env,'start');
 PERFORM pg_temp.reserve_plain(18);
 PERFORM pg_temp.reserve_plain(19);
 UPDATE public.jobs SET status='failed',billing_charged_block=true,charged_block_replay='{}',video_route_addons_base=12 WHERE id=pg_temp.job(18);
 UPDATE public.jobs SET status='failed',video_route_addons_base=12 WHERE id=pg_temp.job(19);
 IF (SELECT addons_base FROM public.video_route_ledger WHERE job_id=pg_temp.job(18) AND kind='addons') IS DISTINCT FROM 12
   OR (SELECT state FROM public.video_route_ledger WHERE job_id=pg_temp.job(18) AND kind='settle') IS DISTINCT FROM 'retry'
 THEN RAISE EXCEPTION 'ASSERT FAIL: a kept routed block lost its add-ons or its settlement'; END IF;
 IF EXISTS (SELECT 1 FROM public.video_route_ledger WHERE job_id=pg_temp.job(19) AND kind='addons')
 THEN RAISE EXCEPTION 'ASSERT FAIL: an unmarked failure recorded add-ons'; END IF;
 RAISE NOTICE 'ok a routed kept block records its delivered add-ons as a completion does';
END $$;

-- A completed job settles exactly as before (the mark is never read for it).
DO $$ DECLARE u uuid; r jsonb; BEGIN
 u:=pg_temp.reserve_managed(17); PERFORM pg_temp.cp(17,40,true);
 UPDATE public.jobs SET status='completed' WHERE id=pg_temp.job(17);
 r:=public.settle_checkpointed_job_reservation(u);
 IF r->'settlement'->>'actualCredits'<>'40' THEN RAISE EXCEPTION 'ASSERT FAIL: a completion changed %',r; END IF;
 RAISE NOTICE 'ok a completion settles as before';
END $$;

RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
