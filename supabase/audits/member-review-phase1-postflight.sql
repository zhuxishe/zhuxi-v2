-- Read-only: inspect the release surface, grants, trigger and aggregate counts.
WITH targets AS (
  SELECT p.oid, p.proname, p.prosecdef, p.proconfig
  FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
    AND p.proname IN ('admin_list_member_review_directory','admin_decide_member_application',
      'admin_preview_member_restore','admin_restore_member_section_checked','admin_update_member_section',
      'admin_save_member_interview')
), totals AS (
  SELECT count(*) AS total,
    count(*) FILTER (WHERE m.status='approved') AS approved,
    count(*) FILTER (WHERE m.status='rejected') AS rejected,
    count(*) FILTER (WHERE m.status='inactive') AS inactive,
    count(*) FILTER (WHERE m.status='pending' AND a.member_id IS NULL AND m.onboarding_step=4
      AND m.profile_stage IN ('submitted','complete') AND i.member_id IS NOT NULL) AS pending,
    count(*) FILTER (WHERE m.status='pending' AND a.member_id IS NOT NULL AND m.onboarding_step=4
      AND m.profile_stage IN ('submitted','complete') AND i.member_id IS NOT NULL) AS ignored
  FROM public.members m
  LEFT JOIN public.member_identity i ON i.member_id=m.id
  LEFT JOIN public.member_application_ignores a ON a.member_id=m.id
  WHERE m.account_status='active' AND m.record_scope='current' AND NOT m.is_test
)
SELECT
  (SELECT count(*)=6 AND count(DISTINCT proname)=6 AND bool_and(
    NOT prosecdef AND has_function_privilege('authenticated',oid,'EXECUTE')
    AND NOT has_function_privilege('anon',oid,'EXECUTE')
    AND NOT has_function_privilege('service_role',oid,'EXECUTE')
    AND 'search_path=""'=ANY(proconfig)
  ) FROM targets) AS public_rpc_ok,
  NOT has_function_privilege('authenticated','public.admin_restore_member_event(bigint,text)','EXECUTE')
    AND NOT has_function_privilege('authenticated',
      'member_approval.admin_update_member_section(uuid,text,jsonb,text,timestamptz)','EXECUTE') AS old_writes_guarded,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.members'::regclass
    AND tgname='member_approval_finish_ignore' AND tgenabled='O') AS ignore_guard,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.interview_evaluations'::regclass
    AND tgname='on_eval_upsert_sync_score' AND tgfoid='public.sync_attractiveness_score()'::regprocedure
    AND tgenabled='O') AND (SELECT prosrc NOT ILIKE '%UPDATE public.members%'
    FROM pg_proc WHERE oid='public.sync_attractiveness_score()'::regprocedure) AS interview_guard,
  (SELECT to_jsonb(t) FROM totals t) AS active_counts;
