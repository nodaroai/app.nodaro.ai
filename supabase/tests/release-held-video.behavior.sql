BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  job uuid := gen_random_uuid();
  cid uuid := gen_random_uuid();
  usage_id uuid;
  keys text[] := ARRAY['held/content-check/'||job||'/'||repeat('b',32)||'/'||job||'.mp4',
                       'held/content-check/'||job||'/'||repeat('c',32)||'/'||job||'.png'];
  video text := 'videos/'||job||'-'||repeat('a',32)||'.mp4';
  thumb text := 'thumbnails/'||job||'-'||repeat('a',32)||'.png';
  delivery jsonb := jsonb_build_object('key',video,'url','https://media.example.test/'||video,
    'thumbnailKey',thumb,'thumbnailUrl','https://media.example.test/'||thumb);
  before_bytes bigint;
BEGIN
  IF has_function_privilege('authenticated','public.admin_release_held_video(text,uuid,uuid,uuid,text[],jsonb)','execute')
    OR has_function_privilege('anon','public.admin_release_held_video(text,uuid,uuid,uuid,text[],jsonb)','execute')
    THEN RAISE EXCEPTION 'client access'; END IF;
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id::text||'@example.test');
  SELECT coalesce(storage_used_bytes,0) INTO before_bytes FROM public.profiles WHERE id=owner_id;
  INSERT INTO public.usage_logs(user_id,action,provider,credits_used,credits_charged,status)
    VALUES(owner_id,'text-to-video','test',12,12,'committed') RETURNING id INTO usage_id;
  INSERT INTO public.jobs(id,user_id,status,job_type,usage_log_id,billing_charged_block,credits_actual,error_message)
    VALUES(job,owner_id,'failed','text-to-video',usage_id,true,12,'blocked');
  INSERT INTO public.content_checks(id,runtime_env,job_id,user_id,hook,supplier,mode,decision,charge_kept,
    held_state,held_sources,held_keys,held_until)
    VALUES(cid,'staging',job,owner_id,'result','fal','enforce','blocked',true,'held',
      jsonb_build_array(jsonb_build_object('source','videos/'||job||'.mp4','from','output','held',true,'bytes',110),
        jsonb_build_object('source','thumbnails/'||job||'.png','from','output','held',true,'bytes',10)),
      keys,now()+interval '1 day');
  IF public.admin_release_held_video('production',cid,job,owner_id,keys,delivery) <> 'unavailable'
    OR public.admin_release_held_video('staging',cid,job,owner_id,keys,NULL) <> 'ready'
    OR public.admin_release_held_video('staging',cid,job,owner_id,keys,delivery-'thumbnailKey') <> 'unavailable'
    THEN RAISE EXCEPTION 'bad preflight'; END IF;
  UPDATE public.jobs SET restricted_at=now() WHERE id=job;
  IF public.admin_release_held_video('staging',cid,job,owner_id,keys,delivery) <> 'unavailable'
    THEN RAISE EXCEPTION 'restricted'; END IF;
  UPDATE public.jobs SET restricted_at=NULL WHERE id=job;
  IF public.admin_release_held_video('staging',cid,job,owner_id,keys,delivery) <> 'published'
    THEN RAISE EXCEPTION 'first release'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.assets WHERE job_id=job AND user_id=owner_id
      AND in_library AND NOT is_library_item AND NOT is_shared AND restricted_at IS NULL
      AND r2_url=delivery->>'url' AND metadata->>'thumbnail_url'=delivery->>'thumbnailUrl')
    THEN RAISE EXCEPTION 'release must appear in the owner private library only'; END IF;
  -- Repeating a release after the owner removes the item must respect that choice.
  UPDATE public.assets SET in_library=false WHERE job_id=job;
  IF public.admin_release_held_video('staging',cid,job,owner_id,keys,delivery) <> 'released'
    OR EXISTS (SELECT 1 FROM public.assets WHERE job_id=job AND in_library)
    THEN RAISE EXCEPTION 'duplicate release'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.jobs WHERE id=job AND status='completed' AND error_message IS NULL
      AND output_data->>'videoUrl'=delivery->>'url' AND output_data->>'thumbnailUrl'=delivery->>'thumbnailUrl'
      AND credits_actual=12 AND usage_log_id=usage_id AND NOT billing_charged_block)
    OR NOT EXISTS (SELECT 1 FROM public.usage_logs WHERE id=usage_id AND status='committed' AND credits_used=12)
    OR NOT EXISTS (SELECT 1 FROM public.content_checks WHERE id=cid AND review='wrong' AND reviewed_by=owner_id)
    OR (SELECT count(*) FROM public.assets WHERE job_id=job AND user_id=owner_id AND r2_key=video)<>1
    OR (SELECT count(*) FROM public.admin_actions WHERE target_id=cid AND action='content_check_video_released')<>1
    OR (SELECT storage_used_bytes FROM public.profiles WHERE id=owner_id) IS DISTINCT FROM before_bytes+120
    THEN RAISE EXCEPTION 'release did not preserve job, billing, assets, review or audit'; END IF;
  RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED';
END $$;
ROLLBACK;
