-- Staff decisions retain the original answers. Only cancellation provenance is player-visible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';

ALTER TABLE public.match_round_submissions
  ADD COLUMN cancelled_by_staff boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT submission_staff_cancellation_state CHECK (NOT cancelled_by_staff OR cancelled_at IS NOT NULL);

ALTER TABLE public.community_notifications DROP CONSTRAINT community_notifications_notification_type_check,
  ADD CONSTRAINT community_notifications_notification_type_check CHECK (notification_type IN (
    'like','comment_like','comment','reply','announcement','report_resolved','content_hidden','content_deleted',
    'warning','mute','permanent_ban','registration_submitted','matching_submitted','birthday_completion',
    'matching_published','matching_unmatched','matching_withdrawn','matching_cancelled','staff_signup_cancelled'
  ));

-- This ledger records private operator evidence. Its transaction-local entry authorizes the
-- exact row transition through existing write guards. Ordinary writes cannot mint evidence.
CREATE TABLE round_registration.staff_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  member_id uuid NOT NULL,
  actor_admin_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('cancel','restore')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 4 AND 500),
  expected_version timestamptz,
  result_version timestamptz,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id()
);
CREATE INDEX staff_changes_submission_idx ON round_registration.staff_changes(submission_id, applied_at DESC);
ALTER TABLE round_registration.staff_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE round_registration.staff_changes FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX staff_changes_member_idx ON round_registration.staff_changes(member_id);
CREATE FUNCTION round_registration.scrub_staff_change_reasons()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE round_registration.staff_changes SET reason='隐私处理已清除' WHERE member_id=NEW.id;
  RETURN NEW;
END
$$;
CREATE TRIGGER registration_staff_changes_member_erasure AFTER UPDATE OF anonymized_at ON public.members
  FOR EACH ROW WHEN (OLD.anonymized_at IS NULL AND NEW.anonymized_at IS NOT NULL)
  EXECUTE FUNCTION round_registration.scrub_staff_change_reasons();

CREATE FUNCTION round_registration.staff_transition(old_row public.match_round_submissions,new_row public.match_round_submissions)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT old_row.cancelled_at IS DISTINCT FROM new_row.cancelled_at AND EXISTS (
    SELECT 1 FROM round_registration.staff_changes c
    WHERE c.id=NULLIF(current_setting('app.round_registration_change',true),'')::uuid
      AND c.transaction_id=pg_current_xact_id() AND c.result_version IS NULL
      AND c.submission_id=old_row.id AND c.member_id=old_row.member_id AND c.round_id=old_row.round_id
      AND c.actor_admin_id=private.member_master_current_admin_id()
      AND c.expected_version IS NOT DISTINCT FROM old_row.updated_at
      AND ((c.operation='cancel' AND old_row.cancelled_at IS NULL AND new_row.cancelled_at=c.applied_at)
        OR (c.operation='restore' AND old_row.cancelled_at IS NOT NULL AND new_row.cancelled_at IS NULL))
      AND (to_jsonb(new_row)-ARRAY['cancelled_at','config_revision','audit_reason','updated_at'])
        IS NOT DISTINCT FROM (to_jsonb(old_row)-ARRAY['cancelled_at','config_revision','audit_reason','updated_at'])
  )
$$;

-- Append narrow branches ahead of the existing player, staff attendance, erasure and
-- review-gate rules. Check the installed function text instead of replacing unrelated guards.
DO $patch$
DECLARE definition text; anchor text;
BEGIN
  definition:=pg_get_functiondef('private.guard_registration_cancellation()'::regprocedure);
  anchor:='  v_privileged := v_privileged OR (TG_OP = ''INSERT''';
  IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'STAFF_SIGNUP_CANCELLATION_BASELINE'; END IF;
  EXECUTE replace(definition,anchor,$body$
  IF TG_OP='UPDATE' THEN
    IF round_registration.staff_transition(OLD,NEW) THEN RETURN NEW; END IF;
    IF OLD.cancelled_at IS NOT NULL AND EXISTS(
      SELECT 1 FROM public.match_rounds WHERE id=OLD.round_id AND purpose='matching'
    ) THEN
      IF NEW.cancelled_at IS NULL
        AND current_setting('app.matching_signup_rejoin',true)=OLD.id::text
        AND OLD.member_id=private.profile_current_approved_member_id()
        AND NEW.round_id=OLD.round_id AND NEW.member_id=OLD.member_id THEN RETURN NEW; END IF;
      IF v_privileged AND OLD.cancelled_at=NEW.cancelled_at
        AND current_setting('app.round_anonymize_member',true)=OLD.member_id::text THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'REGISTRATION_STATE_CHANGED' USING ERRCODE='40001';
    END IF;
  END IF;
$body$||anchor);
  definition:=pg_get_functiondef('private.member_master_guard_round_submission_write()'::regprocedure);
  anchor:='  v_is_privileged := v_is_privileged OR COALESCE(v_roster_signup,false)';
  IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'STAFF_SIGNUP_WRITE_BASELINE'; END IF;
  EXECUTE replace(definition,anchor,$body$
  -- This operation only changes lifecycle state. Preserve even incomplete historical
  -- attendance answers. Separate scope, identity, matching-readiness and capacity triggers run.
  IF TG_OP='UPDATE' AND round_registration.staff_transition(OLD,NEW) THEN RETURN NEW; END IF;
$body$||anchor);
  definition:=pg_get_functiondef('private.guard_matching_profile_readiness()'::regprocedure);
  anchor:='    RAISE EXCEPTION ''MATCHING_PROFILE_INCOMPLETE''';
  IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'STAFF_SIGNUP_READINESS_BASELINE'; END IF;
  EXECUTE replace(definition,anchor,$body$
    -- The matching engine admits some staff-imported submissions without a web profile.
    -- Consult its current round-specific qualification only for a protected restore of
    -- that same saved input. Its sole current exclusion must be this cancellation.
    IF TG_OP='UPDATE' AND OLD.cancelled_at IS NOT NULL AND NEW.cancelled_at IS NULL
      AND OLD.import_metadata IS NOT NULL AND round_registration.staff_transition(OLD,NEW) THEN
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(matching_run.source(OLD.round_id)->'eligibility') e
        WHERE e->>'member_id'=OLD.member_id::text AND e->'import_exempt'='true'::jsonb
          AND e->'reasons'='["cancelled"]'::jsonb) THEN RETURN NEW; END IF;
    END IF;
$body$||anchor);
  definition:=pg_get_functiondef('registration_review_gate.guard_submission()'::regprocedure);
  anchor:='  IF NEW.cancelled_at IS NOT NULL THEN RETURN NEW; END IF;';
  IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'STAFF_SIGNUP_REVIEW_BASELINE'; END IF;
  EXECUTE replace(definition,anchor,$body$
  -- The separate attendance-correction RPC retains its historical exemption.
  -- A new staff restore, including one by a super admin, checks this player's review obligations.
  IF TG_OP='UPDATE' AND NEW.cancelled_at IS NULL AND round_registration.staff_transition(OLD,NEW) THEN
    v_gate:=registration_review_gate.blockers(NEW.member_id,NEW.round_id);
    IF jsonb_array_length(v_gate->'blockers')>0 THEN
      RAISE EXCEPTION 'REGISTRATION_REVIEW_REQUIRED' USING ERRCODE='P0001';
    END IF;
    RETURN NEW;
  END IF;
$body$||anchor);
END
$patch$;

-- Run after all validation and timestamp triggers. Also clear provenance on player rejoin
-- and historical attendance restoration, and prohibit setting the protected column directly.
CREATE FUNCTION round_registration.stamp_lifecycle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    NEW.cancelled_by_staff:=false;
  ELSE
    IF NEW.cancelled_by_staff IS DISTINCT FROM OLD.cancelled_by_staff THEN
      RAISE EXCEPTION 'REGISTRATION_STATE_CHANGED' USING ERRCODE='40001';
    END IF;
    IF (NEW.cancelled_at IS NULL) <> (OLD.cancelled_at IS NULL) THEN
      NEW.cancelled_by_staff:=NEW.cancelled_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM round_registration.staff_changes c
        WHERE c.id=NULLIF(current_setting('app.round_registration_change',true),'')::uuid
          AND c.transaction_id=pg_current_xact_id() AND c.submission_id=OLD.id
          AND c.operation='cancel' AND c.result_version IS NULL AND c.applied_at=NEW.cancelled_at
      );
      NEW.updated_at:=greatest(clock_timestamp(),OLD.updated_at+interval '1 microsecond',NEW.updated_at);
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER zz_stamp_registration_lifecycle BEFORE INSERT OR UPDATE ON public.match_round_submissions
  FOR EACH ROW EXECUTE FUNCTION round_registration.stamp_lifecycle();

CREATE FUNCTION round_registration.check_matching_frozen(p_round_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM matching_run.jobs WHERE round_id=p_round_id AND status IN ('running','failed'))
    OR EXISTS(SELECT 1 FROM public.match_sessions WHERE round_id=p_round_id) THEN
    RAISE EXCEPTION 'ROUND_REGISTRATION_FROZEN' USING ERRCODE='PT409';
  END IF;
END
$$;

CREATE FUNCTION round_registration.manage_staff_change(p_round_id uuid,p_submission_id uuid,p_expected_updated_at timestamptz,
  p_operation text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  r public.match_rounds%ROWTYPE; s public.match_round_submissions%ROWTYPE;
  m public.members%ROWTYPE; c round_registration.staff_changes%ROWTYPE;
  actor uuid; target_member uuid; event_start timestamptz; initial_purpose text;
  prior_change text:=coalesce(current_setting('app.round_registration_change',true),'');
  prior_reason text:=coalesce(current_setting('app.member_master_audit_reason',true),'');
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.admin_users
    WHERE user_id=auth.uid() AND role IN ('admin','super_admin')) THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_operation IS NULL OR p_operation NOT IN ('cancel','restore') THEN
    RAISE EXCEPTION 'REGISTRATION_OPERATION_INVALID' USING ERRCODE='22023'; END IF;
  IF char_length(btrim(coalesce(p_reason,''))) NOT BETWEEN 4 AND 500 THEN
    RAISE EXCEPTION 'MEMBER_MASTER_OPERATION_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
  SELECT purpose INTO initial_purpose FROM public.match_rounds WHERE id=p_round_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROUND_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  -- Matching run capture holds this key before member/round locks, including for retries.
  IF initial_purpose='matching' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('matching-run-job:'||p_round_id::text,0));
  END IF;
  SELECT member_id INTO target_member FROM public.match_round_submissions WHERE id=p_submission_id AND round_id=p_round_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'REGISTRATION_STATE_CHANGED' USING ERRCODE='40001'; END IF;
  -- The attendance editor locks its member rows for SHARE before taking this signup key.
  -- Fixed-activity transitions take the same compatible locks. Matching profile validation
  -- needs UPDATE instead; lock the actor and target in canonical order before validation.
  IF initial_purpose='registration' THEN
    PERFORM 1 FROM public.members WHERE id=target_member OR user_id=auth.uid() ORDER BY id FOR SHARE;
    PERFORM pg_advisory_xact_lock(hashtextextended('registration:'||p_round_id::text||':'||target_member::text,0));
  ELSE
    PERFORM 1 FROM public.members WHERE id=target_member OR user_id=auth.uid() ORDER BY id FOR UPDATE;
  END IF;
  BEGIN
    PERFORM private.peer_lock_admin();
  EXCEPTION WHEN insufficient_privilege THEN RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE='42501';
  END;
  actor:=private.member_master_current_admin_id();
  SELECT * INTO m FROM public.members WHERE id=target_member;
  IF NOT FOUND THEN RAISE EXCEPTION 'REGISTRATION_STATE_CHANGED' USING ERRCODE='40001'; END IF;
  SELECT * INTO s FROM public.match_round_submissions WHERE id=p_submission_id AND round_id=p_round_id AND member_id=m.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REGISTRATION_STATE_CHANGED' USING ERRCODE='40001'; END IF;
  -- Exclusive round lock also serializes legacy/manual match-session creation.
  SELECT * INTO r FROM public.match_rounds WHERE id=p_round_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROUND_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF r.purpose IS DISTINCT FROM initial_purpose OR r.purpose NOT IN ('matching','registration') THEN
    RAISE EXCEPTION 'REGISTRATION_CANCEL_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  IF s.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    -- A replay of this exact committed decision returns its receipt. Any intervening
    -- edit or cancellation/rejoin invalidates the earlier request.
    IF EXISTS (SELECT 1 FROM round_registration.staff_changes a WHERE a.submission_id=s.id
      AND a.actor_admin_id=actor AND a.operation=p_operation AND a.reason=btrim(p_reason)
      AND a.expected_version IS NOT DISTINCT FROM p_expected_updated_at AND a.result_version=s.updated_at) THEN
      RETURN jsonb_build_object('id',s.id,'updated_at',s.updated_at,'cancelled_at',s.cancelled_at);
    END IF;
    RAISE EXCEPTION 'REGISTRATION_STATE_CHANGED' USING ERRCODE='40001';
  END IF;
  IF (p_operation='cancel') <> (s.cancelled_at IS NULL) THEN
    RAISE EXCEPTION 'REGISTRATION_STATE_CHANGED' USING ERRCODE='40001'; END IF;
  IF r.status='matched' AND r.purpose='matching' THEN RAISE EXCEPTION 'ROUND_REGISTRATION_FROZEN' USING ERRCODE='PT409'; END IF;
  IF r.status NOT IN ('open','closed') THEN RAISE EXCEPTION 'REGISTRATION_CANCEL_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  IF r.purpose='matching' THEN
    PERFORM round_registration.check_matching_frozen(r.id);
  ELSE
    event_start:=coalesce(nullif(r.content_config->>'eventStart','')::timestamptz,r.activity_start::timestamp AT TIME ZONE 'Asia/Tokyo');
    IF event_start IS NULL OR clock_timestamp()>=event_start THEN
      RAISE EXCEPTION 'ROUND_REGISTRATION_EVENT_STARTED' USING ERRCODE='55000'; END IF;
  END IF;
  IF m.anonymized_at IS NOT NULL OR NOT (
    (m.account_status='active' AND m.record_scope='current')
    OR (m.account_status='unbound' AND m.user_id IS NULL AND EXISTS(
      SELECT 1 FROM matching_import.identities i WHERE i.round_id=r.id AND i.member_id=m.id))
  ) OR (p_operation='restore' AND (m.status IS DISTINCT FROM 'approved' OR m.membership_type IS DISTINCT FROM 'player')) THEN
    RAISE EXCEPTION 'REGISTRATION_MEMBER_INELIGIBLE' USING ERRCODE='42501'; END IF;

  INSERT INTO round_registration.staff_changes(round_id,submission_id,member_id,actor_admin_id,operation,reason,expected_version)
    VALUES(r.id,s.id,s.member_id,actor,p_operation,btrim(p_reason),p_expected_updated_at) RETURNING * INTO c;
  PERFORM set_config('app.round_registration_change',c.id::text,true);
  PERFORM set_config('app.member_master_audit_reason',c.reason,true);
  UPDATE public.match_round_submissions SET
    cancelled_at=CASE WHEN p_operation='cancel' THEN c.applied_at END, config_revision=r.config_revision
    WHERE id=s.id RETURNING * INTO s;
  UPDATE round_registration.staff_changes SET result_version=s.updated_at WHERE id=c.id;
  PERFORM set_config('app.round_registration_change',prior_change,true);
  PERFORM set_config('app.member_master_audit_reason',prior_reason,true);
  IF p_operation='cancel' AND m.user_id IS NOT NULL THEN
    INSERT INTO public.community_notifications(recipient_member_id,notification_type,round_id,title_zh,title_ja,body_zh,body_ja)
      VALUES(s.member_id,'staff_signup_cancelled',r.id,'工作人员已取消你的报名','スタッフが申込みを取り消しました',
        '工作人员已取消你参加「'||r.round_name||'」的报名。详情可在参与记录中查看。',
        'スタッフが「'||coalesce(nullif(btrim(r.content_config->>'titleJa'),''),r.round_name)||'」への申込みを取り消しました。参加履歴から確認できます。');
  END IF;
  RETURN jsonb_build_object('id',s.id,'updated_at',s.updated_at,'cancelled_at',s.cancelled_at);
END
$$;
CREATE FUNCTION public.admin_manage_round_registration(p_round_id uuid,p_submission_id uuid,p_expected_updated_at timestamptz,
  p_operation text,p_reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT round_registration.manage_staff_change(p_round_id,p_submission_id,p_expected_updated_at,p_operation,p_reason)
$$;

CREATE FUNCTION round_registration.rejoin_matching(p_round_id uuid,p_submission_id uuid,p_expected_updated_at timestamptz,
  p_config_revision integer,p_answers jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  r public.match_rounds%ROWTYPE; s public.match_round_submissions%ROWTYPE; member uuid;
  old_self text:=coalesce(current_setting('app.member_master_submission_self_service',true),'');
  old_rejoin text:=coalesce(current_setting('app.matching_signup_rejoin',true),'');
BEGIN
  member:=private.profile_current_approved_member_id();
  IF auth.uid() IS NULL OR member IS NULL THEN RAISE EXCEPTION 'MEMBER_MASTER_SUBMISSION_MEMBER_INVALID' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('matching-run-job:'||p_round_id::text,0));
  PERFORM 1 FROM public.members WHERE id=member AND anonymized_at IS NULL FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended('matching-submission:'||p_round_id::text||':'||member::text,0));
  SELECT * INTO s FROM public.match_round_submissions WHERE id=p_submission_id AND round_id=p_round_id AND member_id=member FOR UPDATE;
  IF NOT FOUND OR s.cancelled_at IS NULL OR s.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'MATCHING_SUBMISSION_CHANGED' USING ERRCODE='40001'; END IF;
  SELECT * INTO r FROM public.match_rounds WHERE id=p_round_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR r.purpose IS DISTINCT FROM 'matching' THEN RAISE EXCEPTION 'ROUND_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF r.status<>'open' OR clock_timestamp()<r.survey_start OR clock_timestamp()>=r.survey_end THEN
    RAISE EXCEPTION 'MEMBER_MASTER_SUBMISSION_ROUND_CLOSED' USING ERRCODE='55000'; END IF;
  IF r.config_revision IS DISTINCT FROM p_config_revision THEN RAISE EXCEPTION 'ROUND_CONFIG_CHANGED' USING ERRCODE='40001'; END IF;
  PERFORM round_registration.check_matching_frozen(r.id);
  IF jsonb_typeof(p_answers) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'MEMBER_MASTER_SUBMISSION_PAYLOAD_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM set_config('app.member_master_submission_self_service','on',true);
  PERFORM set_config('app.matching_signup_rejoin',s.id::text,true);
  UPDATE public.match_round_submissions SET cancelled_at=NULL,
    game_type_pref=p_answers->>'game_type_pref', gender_pref=p_answers->>'gender_pref',availability=p_answers->'availability',
    interest_tags=ARRAY(SELECT jsonb_array_elements_text(p_answers->'interest_tags')),social_style=p_answers->>'social_style',
    message=p_answers->>'message',custom_answers=coalesce(p_answers->'custom_answers','{}'::jsonb),config_revision=p_config_revision
    WHERE id=s.id RETURNING * INTO s;
  PERFORM set_config('app.matching_signup_rejoin',old_rejoin,true);
  PERFORM set_config('app.member_master_submission_self_service',old_self,true);
  RETURN jsonb_build_object('id',s.id,'updated_at',s.updated_at);
END
$$;
CREATE FUNCTION public.rejoin_my_matching_submission(p_round_id uuid,p_submission_id uuid,p_expected_updated_at timestamptz,
  p_config_revision integer,p_answers jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT round_registration.rejoin_matching(p_round_id,p_submission_id,p_expected_updated_at,p_config_revision,p_answers)
$$;

REVOKE ALL ON FUNCTION round_registration.staff_transition(public.match_round_submissions,public.match_round_submissions),
  round_registration.stamp_lifecycle(),round_registration.scrub_staff_change_reasons(),round_registration.check_matching_frozen(uuid),
  round_registration.manage_staff_change(uuid,uuid,timestamptz,text,text),round_registration.rejoin_matching(uuid,uuid,timestamptz,integer,jsonb),
  public.admin_manage_round_registration(uuid,uuid,timestamptz,text,text),public.rejoin_my_matching_submission(uuid,uuid,timestamptz,integer,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION round_registration.manage_staff_change(uuid,uuid,timestamptz,text,text),round_registration.rejoin_matching(uuid,uuid,timestamptz,integer,jsonb),
  public.admin_manage_round_registration(uuid,uuid,timestamptz,text,text),public.rejoin_my_matching_submission(uuid,uuid,timestamptz,integer,jsonb)
  TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
