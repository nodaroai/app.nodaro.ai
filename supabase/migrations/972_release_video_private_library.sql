-- Make new releases visible in the owner's picker. Leave prior library removals alone.
-- One operator decision restores a held video without running generation or settlement again.
-- The read-only preflight (NULL delivery) and publication use the same eligibility rules.
CREATE OR REPLACE FUNCTION public.admin_release_held_video(
  p_env text, p_check uuid, p_job uuid, p_admin uuid, p_keys text[], p_delivery jsonb
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  c public.content_checks%ROWTYPE;
  j public.jobs%ROWTYPE;
  v jsonb;
  t jsonb;
  media jsonb;
  video_key text;
  thumb_key text;
  n bigint;
BEGIN
  SELECT * INTO c FROM public.content_checks
    WHERE id=p_check AND runtime_env=p_env AND job_id=p_job AND hook='result'
      AND decision='blocked' AND NOT severe AND held_state='held'
      AND held_keys=p_keys AND cardinality(held_keys) IN (1,2)
    FOR UPDATE;
  IF NOT FOUND OR p_admin IS NULL THEN RETURN 'unavailable'; END IF;
  SELECT * INTO j FROM public.jobs WHERE id=p_job AND user_id=c.user_id
    AND deleted_at IS NULL AND restricted_at IS NULL AND parent_job_id IS NULL
    AND relay_job_id IS NULL AND job_type IN ('text-to-video','image-to-video')
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  IF j.status='completed' AND EXISTS (
    SELECT 1 FROM public.admin_actions WHERE action='content_check_video_released'
      AND target_type='content_check' AND target_id::text=p_check::text
  ) THEN RETURN 'released'; END IF;
  IF j.status IS DISTINCT FROM 'failed' OR j.output_data IS NOT NULL OR c.held_until IS NULL
    OR c.held_until <= clock_timestamp() OR c.charge_kept IS DISTINCT FROM true
    OR j.billing_charged_block IS DISTINCT FROM true OR j.billing_force_refund IS TRUE
    OR EXISTS (SELECT 1 FROM public.assets WHERE job_id=p_job)
    OR EXISTS (SELECT 1 FROM public.content_checks WHERE job_id=p_job AND hook='result' AND severe)
    THEN RETURN 'unavailable'; END IF;
  PERFORM 1 FROM public.usage_logs WHERE id=j.usage_log_id AND status='committed' FOR SHARE;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  SELECT item INTO v FROM jsonb_array_elements(c.held_sources) item
    WHERE item->>'source'='videos/'||p_job::text||'.mp4' AND item->>'from'='output' AND item->>'held'='true';
  SELECT item INTO t FROM jsonb_array_elements(c.held_sources) item
    WHERE item->>'source'='thumbnails/'||p_job::text||'.png' AND item->>'from'='output' AND item->>'held'='true';
  IF v IS NULL OR (cardinality(p_keys)=2 AND t IS NULL) THEN RETURN 'unavailable'; END IF;
  IF p_delivery IS NULL THEN RETURN 'ready'; END IF;
  video_key := p_delivery->>'key';
  thumb_key := p_delivery->>'thumbnailKey';
  IF video_key IS NULL OR video_key !~ ('^videos/'||p_job::text||'-[a-f0-9]{32}[.]mp4$')
    OR (t IS NULL) <> (thumb_key IS NULL)
    OR (thumb_key IS NOT NULL AND thumb_key !~ ('^thumbnails/'||p_job::text||'-[a-f0-9]{32}[.]png$'))
    OR coalesce(right(p_delivery->>'url',length(video_key)+1),'') <> '/'||video_key
    OR (t IS NOT NULL AND coalesce(right(p_delivery->>'thumbnailUrl',length(thumb_key)+1),'') <> '/'||thumb_key)
    THEN RETURN 'unavailable'; END IF;
  media := jsonb_strip_nulls(jsonb_build_object('videoUrl',p_delivery->>'url',
    'thumbnailUrl',CASE WHEN t IS NOT NULL THEN p_delivery->>'thumbnailUrl' END));
  n := (v->>'bytes')::bigint + coalesce((t->>'bytes')::bigint,0);
  IF n IS NULL OR n <= 0 THEN RETURN 'unavailable'; END IF;
  INSERT INTO public.admin_actions(admin_user_id,action,target_type,target_id,payload)
    VALUES(p_admin,'content_check_video_released','content_check',p_check,
      jsonb_build_object('jobId',p_job,'env',p_env));
  UPDATE public.jobs SET status='completed',progress=100,output_data=media,completed_at=now(),
    error_message=NULL,error_detail=NULL,error_hint=NULL,billing_charged_block=false,charged_block_replay=NULL
    WHERE id=p_job;
  INSERT INTO public.assets(user_id,job_id,type,r2_key,r2_url,filename,mime_type,size_bytes,upload_source,source,source_detail,in_library,is_library_item,is_shared,metadata)
    VALUES(j.user_id,p_job,'video',video_key,media->>'videoUrl',split_part(video_key,'/',2),'video/mp4',
      (v->>'bytes')::bigint,'generated',j.source,j.source_detail,true,false,false,
      jsonb_strip_nulls(jsonb_build_object('thumbnail_url',media->>'thumbnailUrl')));
  PERFORM public.increment_storage(j.user_id,n);
  UPDATE public.content_checks SET review='wrong',reviewed_at=now(),reviewed_by=p_admin WHERE id=p_check;
  RETURN 'published';
END
$$;
REVOKE ALL ON FUNCTION public.admin_release_held_video(text,uuid,uuid,uuid,text[],jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_release_held_video(text,uuid,uuid,uuid,text[],jsonb) TO service_role;
