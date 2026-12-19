-- Approval decisions use the version seen by the reviewer. Do not rewrite any
-- historical events, historical records or outstanding queue markers at install.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';
CREATE SCHEMA member_approval AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA member_approval FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA member_approval TO authenticated;

-- Retain the complete installed writer (including the identity and birth-date
-- patches) behind an internal boundary. The public generic editor still supports
-- every non-decision write, including changing the interview date.
ALTER FUNCTION public.admin_update_member_section(uuid,text,jsonb,text,timestamptz)
  SET SCHEMA member_approval;
REVOKE ALL ON FUNCTION member_approval.admin_update_member_section(uuid,text,jsonb,text,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION member_approval.edit_section(
  p_member_id uuid,p_section text,p_payload jsonb,p_reason text,p_expected_updated_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_section='application' AND p_payload ? 'status' THEN
    RAISE EXCEPTION 'MEMBER_DECISION_VERSION_REQUIRED' USING ERRCODE='PT409';
  END IF;
  RETURN member_approval.admin_update_member_section(p_member_id,p_section,p_payload,p_reason,p_expected_updated_at);
END;
$$;
CREATE FUNCTION public.admin_update_member_section(
  p_member_id uuid,p_section text,p_payload jsonb,p_reason text,p_expected_updated_at timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT member_approval.edit_section(p_member_id,p_section,p_payload,p_reason,p_expected_updated_at)
$$;

-- Serialize decisions, triage and onboarding on the same member. No change to
-- the queue API: it already checks the original version, pending, no ignore and
-- completeness in one transaction. Only its internal writer changes.
CREATE OR REPLACE FUNCTION private.admin_approve_pending_application(
  p_member_id uuid, p_reason text, p_expected_updated_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_updated_at timestamptz;
BEGIN
  PERFORM private.peer_lock_admin();
  v_updated_at := private.pending_application_lock_candidate(p_member_id);
  IF p_expected_updated_at IS NULL OR v_updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'PENDING_APPLICATION_VERSION_CONFLICT' USING ERRCODE='PT409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_application_ignores WHERE member_id=p_member_id) THEN
    RAISE EXCEPTION 'PENDING_APPLICATION_ALREADY_IGNORED' USING ERRCODE='PT409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.members WHERE id=p_member_id AND is_test) THEN
    RAISE EXCEPTION 'PENDING_APPLICATION_NOT_ELIGIBLE' USING ERRCODE='PT409';
  END IF;
  RETURN member_approval.admin_update_member_section(
    p_member_id,'application','{"status":"approved"}'::jsonb,p_reason,p_expected_updated_at
  );
END;
$$;

CREATE FUNCTION member_approval.decide(
  p_member_id uuid,p_status text,p_reason text,p_expected_updated_at timestamptz,
  p_expected_status text,p_expected_ignored_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m public.members%ROWTYPE;
  ignored_at_now timestamptz;
BEGIN
  PERFORM private.peer_lock_admin();
  SELECT * INTO m FROM public.members WHERE id=p_member_id FOR UPDATE;
  IF NOT FOUND OR m.record_scope IS DISTINCT FROM 'current' OR m.account_status IS DISTINCT FROM 'active'
      OR m.anonymized_at IS NOT NULL THEN
    RAISE EXCEPTION 'MEMBER_DECISION_UNAVAILABLE' USING ERRCODE='PT409';
  END IF;
  SELECT ignored_at INTO ignored_at_now FROM public.member_application_ignores WHERE member_id=p_member_id FOR UPDATE;
  IF p_expected_updated_at IS NULL OR m.updated_at IS DISTINCT FROM p_expected_updated_at
      OR m.status IS DISTINCT FROM p_expected_status OR ignored_at_now IS DISTINCT FROM p_expected_ignored_at THEN
    RAISE EXCEPTION 'MEMBER_DECISION_VERSION_CONFLICT' USING ERRCODE='PT409';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('pending','approved','rejected','inactive') OR p_status=m.status THEN
    RAISE EXCEPTION 'MEMBER_DECISION_INVALID' USING ERRCODE='22023';
  END IF;
  RETURN member_approval.admin_update_member_section(
    p_member_id,'application',jsonb_build_object('status',p_status),p_reason,p_expected_updated_at
  );
END;
$$;
CREATE FUNCTION public.admin_decide_member_application(
  p_member_id uuid,p_status text,p_reason text,p_expected_updated_at timestamptz,
  p_expected_status text,p_expected_ignored_at timestamptz
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT member_approval.decide(p_member_id,p_status,p_reason,p_expected_updated_at,p_expected_status,p_expected_ignored_at)
$$;

-- A marker belongs to the current pending period. Also retire legacy markers on
-- a later transition back into pending; no historical data cleanup on install.
CREATE FUNCTION member_approval.finish_ignore() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  marker public.member_application_ignores%ROWTYPE;
  actor uuid;
BEGIN
  DELETE FROM public.member_application_ignores WHERE member_id=NEW.id RETURNING * INTO marker;
  IF FOUND THEN
    actor := private.member_master_current_admin_id();
    INSERT INTO private.member_profile_audit_log(
      member_id,member_id_snapshot,action_type,section,changed_fields,
      before_values,after_values,reason,source,actor_user_id,actor_admin_id,actor_name
    ) VALUES (
      NEW.id,NEW.id,'related_record_change','application_queue',ARRAY['ignored'],
      to_jsonb(marker)||jsonb_build_object('ignored',true),
      jsonb_build_object('ignored',false,'auto_closed',true,'status',NEW.status),
      '审批状态变更，自动结束原忽略标记','system',(SELECT auth.uid()),actor,
      (SELECT name FROM public.admin_users WHERE id=actor)
    );
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER member_approval_finish_ignore AFTER UPDATE OF status ON public.members
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.anonymized_at IS NULL)
  EXECUTE FUNCTION member_approval.finish_ignore();

-- Only the guarded restore can call the original full-section restoration.
-- A read-only preview projects exactly the old keys to be restored. Include
-- the live section snapshot in the token: edits to child rows do not always
-- advance members.updated_at. The token never grants permission by itself.
-- The saved evaluation snapshot includes a derived interviewer_name. Its
-- writer always obtains that name from admin_users and rejects it as input.
-- Adapt the restore call only, leaving the historical event immutable.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.admin_restore_member_event(bigint,text)'::regprocedure);
  original text := $fragment$    v_source_event.before_values,
    COALESCE(v_target_admin_id, v_admin_id),
    true$fragment$;
BEGIN
  IF position(original IN definition) = 0 THEN
    RAISE EXCEPTION 'MEMBER_RESTORE_BASELINE_MISMATCH';
  END IF;
  EXECUTE replace(definition, original, $fragment$    CASE WHEN v_source_event.section='interview_evaluation'
      THEN v_source_event.before_values - 'interviewer_name' ELSE v_source_event.before_values END,
    COALESCE(v_target_admin_id, v_admin_id),
    true$fragment$);
END;
$migration$;
REVOKE ALL ON FUNCTION public.admin_restore_member_event(bigint,text) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION member_approval.preview_restore(p_member_id uuid,p_event_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  ev private.member_profile_audit_log%ROWTYPE;
  m public.members%ROWTYPE;
  reviewed_by uuid := private.member_master_current_admin_id();
  current_values jsonb;
  changes jsonb;
  ignored_at_now timestamptz;
BEGIN
  IF reviewed_by IS NULL OR NOT private.member_master_is_super_admin() THEN
    RAISE EXCEPTION 'MEMBER_MASTER_SUPER_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  SELECT * INTO m FROM public.members WHERE id=p_member_id;
  IF NOT FOUND OR m.record_scope IS DISTINCT FROM 'current' OR m.anonymized_at IS NOT NULL THEN
    RAISE EXCEPTION 'MEMBER_MASTER_EVENT_NOT_RESTORABLE' USING ERRCODE='22023';
  END IF;
  SELECT * INTO ev FROM private.member_profile_audit_log WHERE id=p_event_id AND member_id_snapshot=m.id;
  IF NOT FOUND OR ev.action_type NOT IN ('admin_section_update','admin_restore')
     OR ev.section NOT IN ('identity','language','interests','personality','boundaries','quiz',
       'application','verification','interview_evaluation','roles','workflow')
     OR ev.before_values='{}'::jsonb THEN
    RAISE EXCEPTION 'MEMBER_MASTER_EVENT_NOT_RESTORABLE' USING ERRCODE='22023';
  END IF;
  IF ev.section='application' AND m.account_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'MEMBER_DECISION_UNAVAILABLE' USING ERRCODE='PT409';
  END IF;
  IF ev.section='interview_evaluation' THEN
    reviewed_by := (ev.before_values->>'interviewer_id')::uuid;
    IF reviewed_by IS NULL OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE id=reviewed_by) THEN
      RAISE EXCEPTION 'MEMBER_MASTER_EVENT_NOT_RESTORABLE' USING ERRCODE='22023';
    END IF;
    ev.before_values := ev.before_values || jsonb_build_object('interviewer_name',
      (SELECT name FROM public.admin_users WHERE id=reviewed_by));
  END IF;
  current_values := private.member_master_section_snapshot(m.id,ev.section,reviewed_by);
  SELECT ignored_at INTO ignored_at_now FROM public.member_application_ignores WHERE member_id=m.id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('field',t.key,'current',current_values->t.key,'target',t.value)
    ORDER BY t.key),'[]'::jsonb) INTO changes
    FROM jsonb_each(ev.before_values) AS t
    WHERE t.value IS DISTINCT FROM current_values->t.key;
  RETURN jsonb_build_object('member_id',m.id,'event_id',ev.id::text,'section',ev.section,
    'updated_at',m.updated_at,'changes',changes,
    'ends_ignore',ignored_at_now IS NOT NULL AND ev.section='application'
      AND ev.before_values ? 'status' AND m.status IS DISTINCT FROM ev.before_values->>'status',
    'token',encode(sha256(convert_to(jsonb_build_array(m.id,ev.id,m.updated_at,m.status,
      ignored_at_now,current_values,ev.before_values)::text,'UTF8')),'hex'));
END;
$$;
CREATE FUNCTION public.admin_preview_member_restore(p_member_id uuid,p_event_id bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT member_approval.preview_restore(p_member_id,p_event_id)
$$;

CREATE FUNCTION member_approval.restore(
  p_member_id uuid,p_event_id bigint,p_reason text,p_expected_updated_at timestamptz,
  p_preview_token text,p_confirm_full boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  preview jsonb;
  result jsonb;
BEGIN
  PERFORM private.peer_lock_admin();
  IF NOT private.member_master_is_super_admin() THEN
    RAISE EXCEPTION 'MEMBER_MASTER_SUPER_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_confirm_full IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'MEMBER_RESTORE_CONFIRMATION_REQUIRED' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.members WHERE id=p_member_id FOR UPDATE;
  preview := member_approval.preview_restore(p_member_id,p_event_id);
  IF p_expected_updated_at IS DISTINCT FROM (preview->>'updated_at')::timestamptz
    OR p_preview_token IS DISTINCT FROM preview->>'token' THEN
    RAISE EXCEPTION 'MEMBER_RESTORE_VERSION_CONFLICT' USING ERRCODE='PT409';
  END IF;
  IF preview->'changes'='[]'::jsonb THEN
    RAISE EXCEPTION 'MEMBER_MASTER_RESTORE_NO_CHANGES' USING ERRCODE='22023';
  END IF;
  result := public.admin_restore_member_event(p_event_id,p_reason);
  -- Never commit a wider operation than the super administrator previewed,
  -- even if another transaction modified a child record after the preview.
  IF EXISTS (
    SELECT 1 FROM private.member_profile_audit_log a
    WHERE a.id=(result->>'event_id')::bigint AND EXISTS (
      SELECT 1 FROM unnest(a.changed_fields) k
      WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(preview->'changes') d
        WHERE d->>'field'=k AND d->'current' IS NOT DISTINCT FROM coalesce(a.before_values->k,'null'::jsonb)
          AND d->'target' IS NOT DISTINCT FROM coalesce(a.after_values->k,'null'::jsonb))
    )
  ) THEN
    RAISE EXCEPTION 'MEMBER_RESTORE_VERSION_CONFLICT' USING ERRCODE='PT409';
  END IF;
  RETURN result;
END;
$$;
CREATE FUNCTION public.admin_restore_member_section_checked(
  p_member_id uuid,p_event_id bigint,p_reason text,p_expected_updated_at timestamptz,
  p_preview_token text,p_confirm_full boolean
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT member_approval.restore(p_member_id,p_event_id,p_reason,p_expected_updated_at,p_preview_token,p_confirm_full)
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA member_approval FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION member_approval.edit_section(uuid,text,jsonb,text,timestamptz),
  member_approval.decide(uuid,text,text,timestamptz,text,timestamptz),
  member_approval.preview_restore(uuid,bigint),member_approval.restore(uuid,bigint,text,timestamptz,text,boolean)
  TO authenticated;
REVOKE ALL ON FUNCTION public.admin_update_member_section(uuid,text,jsonb,text,timestamptz),
  public.admin_decide_member_application(uuid,text,text,timestamptz,text,timestamptz),
  public.admin_preview_member_restore(uuid,bigint),public.admin_restore_member_section_checked(uuid,bigint,text,timestamptz,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_member_section(uuid,text,jsonb,text,timestamptz),
  public.admin_decide_member_application(uuid,text,text,timestamptz,text,timestamptz),
  public.admin_preview_member_restore(uuid,bigint),public.admin_restore_member_section_checked(uuid,bigint,text,timestamptz,text,boolean)
  TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
