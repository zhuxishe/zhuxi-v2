-- A captain is an optional operational assignment to one active result. Keep the
-- identity out of the result shared by every participant. No historical backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='2min';
SELECT pg_advisory_xact_lock(hashtextextended('member-master-migration',0));

CREATE TABLE matching_board.result_captains (
  result_id uuid PRIMARY KEY REFERENCES public.match_results(id) ON DELETE CASCADE,
  captain_member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  version integer NOT NULL CHECK (version > 0)
);
CREATE INDEX result_captains_member_idx ON matching_board.result_captains(captain_member_id) WHERE captain_member_id IS NOT NULL;
CREATE TABLE matching_board.captain_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  result_id uuid NOT NULL REFERENCES public.match_results(id) ON DELETE CASCADE,
  version integer NOT NULL,
  publication_version integer NOT NULL,
  actor_admin_id uuid NOT NULL,
  previous_member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  next_member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(result_id,version)
);
ALTER TABLE matching_board.result_captains ENABLE ROW LEVEL SECURITY;
ALTER TABLE matching_board.captain_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON matching_board.result_captains,matching_board.captain_changes FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION matching_board.saved_captains(p_session_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('memberIds',matching_publication.member_ids(r.member_a_id,r.member_b_id,r.group_members),
    'captainId',c.captain_member_id) ORDER BY r.id),'[]'::jsonb)
  FROM public.match_results r JOIN matching_board.result_captains c ON c.result_id=r.id
  WHERE r.session_id=p_session_id AND r.status<>'cancelled' AND c.captain_member_id IS NOT NULL
$$;

-- Caller holds the session's row lock, validates membership and supplies the
-- authenticated administrator. A stored null retains the version after clearing.
CREATE FUNCTION matching_board.write_captain(p_result_id uuid,p_member_id uuid,p_admin uuid,p_reason text,p_pub_version integer)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $$
DECLARE prior matching_board.result_captains%ROWTYPE; next_version integer;
BEGIN
  SELECT * INTO prior FROM matching_board.result_captains WHERE result_id=p_result_id FOR UPDATE;
  IF prior.captain_member_id IS NOT DISTINCT FROM p_member_id THEN RETURN COALESCE(prior.version,0); END IF;
  next_version:=COALESCE(prior.version,0)+1;
  INSERT INTO matching_board.result_captains(result_id,captain_member_id,version)
    VALUES(p_result_id,p_member_id,next_version) ON CONFLICT(result_id) DO UPDATE
    SET captain_member_id=excluded.captain_member_id,version=excluded.version;
  INSERT INTO matching_board.captain_changes(result_id,version,publication_version,actor_admin_id,previous_member_id,next_member_id,reason)
    VALUES(p_result_id,next_version,p_pub_version,p_admin,prior.captain_member_id,p_member_id,btrim(p_reason));
  RETURN next_version;
END;
$$;

-- A legacy save has no captain payload. It can carry an assignment to a new
-- result ID only when the complete set of members still matches. New clients
-- send the full list and an invalid or repeated assignment rejects the save.
CREATE FUNCTION matching_board.save_captains(p_session_id uuid,p_assignments jsonb,p_explicit boolean,p_admin uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; members uuid[]; captain uuid; target_id uuid; seen uuid[]:='{}';
BEGIN
  IF jsonb_typeof(p_assignments) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'MATCH_BOARD_CAPTAIN_INVALID' USING ERRCODE='22023'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_assignments) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'memberIds') IS DISTINCT FROM 'array'
      OR jsonb_typeof(item->'captainId') IS DISTINCT FROM 'string' OR item-ARRAY['captainId','memberIds']<>'{}'::jsonb THEN
      RAISE EXCEPTION 'MATCH_BOARD_CAPTAIN_INVALID' USING ERRCODE='22023';
    END IF;
    BEGIN
      captain:=(item->>'captainId')::uuid;
      SELECT array_agg(id ORDER BY id) INTO members FROM (SELECT value::uuid id FROM jsonb_array_elements_text(item->'memberIds')) listed;
    EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'MATCH_BOARD_CAPTAIN_INVALID' USING ERRCODE='22023'; END;
    IF COALESCE(cardinality(members),0)<2 OR array_position(members,NULL) IS NOT NULL OR NOT captain=ANY(members)
      OR cardinality(members)<>(SELECT count(DISTINCT id) FROM unnest(members) ids(id)) THEN
      RAISE EXCEPTION 'MATCH_BOARD_CAPTAIN_INVALID' USING ERRCODE='22023';
    END IF;
    SELECT r.id INTO target_id FROM public.match_results r WHERE r.session_id=p_session_id AND r.status IN ('draft','locked')
      AND matching_publication.member_ids(r.member_a_id,r.member_b_id,r.group_members)=members;
    IF target_id IS NULL AND NOT p_explicit THEN CONTINUE; END IF;
    IF target_id IS NULL OR target_id=ANY(seen) OR EXISTS(SELECT 1 FROM public.members m WHERE m.id=captain AND m.anonymized_at IS NOT NULL) THEN
      RAISE EXCEPTION 'MATCH_BOARD_CAPTAIN_INVALID' USING ERRCODE='22023';
    END IF;
    seen:=array_append(seen,target_id);
    PERFORM matching_board.write_captain(target_id,captain,p_admin,p_reason,0);
  END LOOP;
  FOR target_id IN SELECT r.id FROM public.match_results r JOIN matching_board.result_captains c ON c.result_id=r.id
    WHERE r.session_id=p_session_id AND r.status IN ('draft','locked') AND c.captain_member_id IS NOT NULL AND NOT r.id=ANY(seen)
  LOOP
    PERFORM matching_board.write_captain(target_id,NULL,p_admin,p_reason,0);
  END LOOP;
END;
$$;

-- Invalidate the duty even if a legacy adjustment later restores a cancelled
-- result ID. Changing only the slot or publishing/withdrawing preserves it.
CREATE FUNCTION matching_board.invalidate_result_captain() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.status='cancelled' OR OLD.session_id IS DISTINCT FROM NEW.session_id OR
    matching_publication.member_ids(OLD.member_a_id,OLD.member_b_id,OLD.group_members) IS DISTINCT FROM
    matching_publication.member_ids(NEW.member_a_id,NEW.member_b_id,NEW.group_members) THEN
    UPDATE matching_board.result_captains SET captain_member_id=NULL,version=version+1
      WHERE result_id=NEW.id AND captain_member_id IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER matching_board_invalidate_result_captain AFTER UPDATE OF status,member_a_id,member_b_id,group_members,session_id ON public.match_results
  FOR EACH ROW EXECUTE FUNCTION matching_board.invalidate_result_captain();

CREATE FUNCTION matching_board.erase_captain() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE matching_board.result_captains SET captain_member_id=NULL,version=version+1 WHERE captain_member_id=NEW.id;
  UPDATE matching_board.captain_changes SET previous_member_id=NULLIF(previous_member_id,NEW.id),
    next_member_id=NULLIF(next_member_id,NEW.id),reason='隐私处理已清除' WHERE NEW.id IN (previous_member_id,next_member_id);
  RETURN NEW;
END;
$$;
CREATE TRIGGER matching_board_erase_captain AFTER UPDATE OF anonymized_at ON public.members
  FOR EACH ROW WHEN (NEW.anonymized_at IS NOT NULL AND OLD.anonymized_at IS NULL) EXECUTE FUNCTION matching_board.erase_captain();

-- Extend the established save transaction without changing its parameters, CAS
-- locks, payload hash or idempotent receipt. Derive layout from the private
-- rows for both review and the final publication proof, not from editable JSON.
DO $migration$
DECLARE definition text; anchor text;
BEGIN
  definition:=pg_get_functiondef('matching_board.current_layout(uuid)'::regprocedure);
  anchor:=' END FROM existing';
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'MATCH_CAPTAIN_LAYOUT_DEPENDENCY'; END IF;
  EXECUTE replace(definition,anchor,$patch$ END
    || (SELECT CASE WHEN jsonb_array_length(captains)>0 THEN jsonb_build_object('captains',captains) ELSE '{}'::jsonb END
        FROM (SELECT matching_board.saved_captains(p_session_id) captains) saved) FROM existing$patch$);

  definition:=pg_get_functiondef('matching_board.capture(uuid,uuid)'::regprocedure);
  anchor:='''layout'',v_layout,''read_only''';
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'MATCH_CAPTAIN_CAPTURE_DEPENDENCY'; END IF;
  EXECUTE replace(definition,anchor,$patch$'layout',jsonb_build_object('captains','[]'::jsonb)||v_layout,
    'captain_versions',COALESCE((SELECT jsonb_object_agg(c.result_id,c.version) FROM matching_board.result_captains c
      JOIN public.match_results r ON r.id=c.result_id WHERE r.session_id=p_session_id AND r.status<>'cancelled'),'{}'::jsonb),'read_only'$patch$);

  definition:=pg_get_functiondef('matching_board.save(uuid,uuid,uuid,text,text,jsonb,uuid[],jsonb,jsonb,uuid[],text)'::regprocedure);
  anchor:='DECLARE v_session public.match_sessions%ROWTYPE;';
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'MATCH_CAPTAIN_SAVE_DECLARATION_DEPENDENCY'; END IF;
  definition:=replace(definition,anchor,anchor||' v_captains jsonb; v_explicit boolean;');
  anchor:=' v_source:=v_capture#>''{capture,source}'';';
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'MATCH_CAPTAIN_SAVE_CAPTURE_DEPENDENCY'; END IF;
  definition:=replace(definition,anchor,anchor||$patch$
    v_explicit:=p_layout ? 'captains';
    v_captains:=COALESCE(p_layout->'captains',v_capture#>'{layout,captains}','[]'::jsonb);
    p_layout:=p_layout-'captains';$patch$);
  anchor:=' PERFORM matching_board.assert_member_locks(p_session_id);';
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'MATCH_CAPTAIN_SAVE_PERSIST_DEPENDENCY'; END IF;
  EXECUTE replace(definition,anchor,' PERFORM matching_board.save_captains(p_session_id,v_captains,v_explicit,p_actor_admin_id,p_reason);'||E'\n'||anchor);
END;
$migration$;

-- Post-publication assignment is narrowly scoped: no result/status/notification
-- changes. Match the publication and the last observed assignment version even
-- after clearing, so an old tab cannot overwrite a newer correction.
CREATE FUNCTION matching_publication.set_captain(p_session_id uuid,p_result_id uuid,p_expected_publication_version integer,
  p_expected_captain_version integer,p_captain_member_id uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=matching_publication.require_admin(p_reason); target public.match_results%ROWTYPE;
  session_row public.match_sessions%ROWTYPE; current_version integer;
BEGIN
  SELECT s.* INTO session_row FROM public.match_sessions s WHERE s.id=p_session_id FOR UPDATE;
  SELECT * INTO target FROM public.match_results WHERE id=p_result_id AND session_id=p_session_id FOR UPDATE;
  IF target.id IS NULL OR session_row.status<>'confirmed' OR session_row.id IS DISTINCT FROM target.session_id OR target.status<>'confirmed'
    OR p_expected_publication_version IS DISTINCT FROM session_row.publication_version OR target.publication_version<>session_row.publication_version
    OR target.publication_version<=0 OR NOT EXISTS(SELECT 1 FROM public.match_rounds d
      WHERE d.id=session_row.round_id AND d.deleted_at IS NULL AND d.purpose='matching')
    OR NOT EXISTS(SELECT 1 FROM matching_publication.active_assignments a JOIN matching_publication.publications p ON p.id=a.publication_id
      WHERE a.result_id=target.id AND a.round_id=session_row.round_id AND p.session_id=session_row.id
        AND p.version=target.publication_version AND p.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'MATCH_CAPTAIN_PUBLICATION_STALE' USING ERRCODE='PT409';
  END IF;
  IF p_captain_member_id IS NOT NULL THEN
    IF NOT p_captain_member_id=ANY(matching_publication.member_ids(target.member_a_id,target.member_b_id,target.group_members)) THEN
      RAISE EXCEPTION 'MATCH_CAPTAIN_MEMBER_INVALID' USING ERRCODE='22023';
    END IF;
    PERFORM 1 FROM public.members WHERE id=p_captain_member_id AND status='approved' AND account_status='active'
      AND anonymized_at IS NULL AND user_id IS NOT NULL FOR SHARE NOWAIT;
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM matching_publication.active_assignments a
        WHERE a.round_id=session_row.round_id AND a.result_id=target.id AND a.member_id=p_captain_member_id) THEN
      RAISE EXCEPTION 'MATCH_CAPTAIN_MEMBER_INVALID' USING ERRCODE='22023';
    END IF;
  END IF;
  SELECT version INTO current_version FROM matching_board.result_captains WHERE result_id=p_result_id FOR UPDATE;
  IF p_expected_captain_version IS DISTINCT FROM COALESCE(current_version,0) THEN RAISE EXCEPTION 'MATCH_CAPTAIN_STALE' USING ERRCODE='PT409'; END IF;
  current_version:=matching_board.write_captain(target.id,p_captain_member_id,actor,p_reason,target.publication_version);
  RETURN jsonb_build_object('result_id',target.id,'publication_version',target.publication_version,'captain_member_id',p_captain_member_id,'captain_version',current_version);
EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'MATCH_CAPTAIN_BUSY' USING ERRCODE='PT409';
END;
$$;

CREATE FUNCTION matching_publication.my_captain_results() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('result_id',r.id,'publication_version',r.publication_version) ORDER BY r.id),'[]'::jsonb)
  FROM public.members m
  JOIN matching_board.result_captains c ON c.captain_member_id=m.id
  JOIN public.match_results r ON r.id=c.result_id
  JOIN public.match_sessions s ON s.id=r.session_id AND s.status='confirmed' AND s.publication_version=r.publication_version
  JOIN public.match_rounds d ON d.id=s.round_id AND d.purpose='matching' AND d.deleted_at IS NULL
  JOIN matching_publication.active_assignments a ON a.member_id=m.id AND a.result_id=r.id AND a.round_id=d.id
  JOIN matching_publication.publications p ON p.id=a.publication_id AND p.session_id=s.id AND p.version=r.publication_version AND p.withdrawn_at IS NULL
  WHERE m.user_id=(SELECT auth.uid()) AND m.status='approved' AND m.account_status='active' AND m.anonymized_at IS NULL
    AND r.status='confirmed' AND r.publication_version>0 AND m.id=ANY(matching_publication.member_ids(r.member_a_id,r.member_b_id,r.group_members))
    AND (NOT d.is_test OR private.test_account_round_allowed(d.id,m.id))
$$;
CREATE FUNCTION public.admin_set_published_match_captain(p_session_id uuid,p_result_id uuid,p_expected_publication_version integer,p_expected_captain_version integer,p_captain_member_id uuid,p_reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT matching_publication.set_captain(p_session_id,p_result_id,p_expected_publication_version,p_expected_captain_version,p_captain_member_id,p_reason)
$$;
CREATE FUNCTION public.get_my_match_captain_results() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT matching_publication.my_captain_results()
$$;
REVOKE ALL ON FUNCTION matching_board.saved_captains(uuid),matching_board.write_captain(uuid,uuid,uuid,text,integer),
  matching_board.save_captains(uuid,jsonb,boolean,uuid,text),matching_board.invalidate_result_captain(),matching_board.erase_captain(),
  matching_publication.set_captain(uuid,uuid,integer,integer,uuid,text),matching_publication.my_captain_results(),
  public.admin_set_published_match_captain(uuid,uuid,integer,integer,uuid,text),public.get_my_match_captain_results()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION matching_publication.set_captain(uuid,uuid,integer,integer,uuid,text),matching_publication.my_captain_results(),
  public.admin_set_published_match_captain(uuid,uuid,integer,integer,uuid,text),public.get_my_match_captain_results() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
