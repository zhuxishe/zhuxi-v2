-- Matching activities on the unified review: a player reviews only the members
-- of their own published group (the partner of a pair, or the other members of
-- a larger group). Attendees added by staff belong to no published group, so
-- they stay visible to everyone in the activity and may review everyone.
-- Registration events and the old five-question reviews keep their rules.
-- No stored review, report, request, setting or requirement is rewritten.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='2min';

DO $dependencies$
BEGIN
 IF to_regprocedure('unified_peer_review.current_match(uuid,uuid)') IS NULL
   OR to_regprocedure('unified_peer_review.is_unified(uuid)') IS NULL
   OR to_regprocedure('unified_peer_review.can_request_no_match(uuid,uuid)') IS NULL
   OR to_regprocedure('private.peer_lock_pair(uuid,uuid,uuid)') IS NULL
   OR to_regprocedure('registration_review_gate.requirement(uuid,uuid)') IS NULL THEN
   RAISE EXCEPTION 'REVIEW_GROUP_DEPENDENCIES_MISSING';
 END IF;
END;
$dependencies$;

CREATE FUNCTION unified_peer_review.group_scoped(p_round_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT unified_peer_review.is_unified(p_round_id)
   AND EXISTS(SELECT 1 FROM public.match_rounds r WHERE r.id=p_round_id AND r.purpose='matching')
$function$;

-- An included attendee whom staff added and who is in no published group.
CREATE FUNCTION unified_peer_review.attendance_added(p_round_id uuid,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT unified_peer_review.group_scoped(p_round_id)
   AND EXISTS(SELECT 1 FROM private.round_peer_review_participants p
     WHERE p.round_id=p_round_id AND p.member_id=p_member_id AND p.included AND p.source='manual')
   AND unified_peer_review.current_match(p_round_id,p_member_id) IS NULL
$function$;

-- Scope only. Every caller still checks eligibility and the review window.
CREATE FUNCTION unified_peer_review.pair_allowed(p_round_id uuid,p_actor uuid,p_target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT NOT unified_peer_review.group_scoped(p_round_id)
   OR COALESCE(unified_peer_review.current_match(p_round_id,p_actor)=unified_peer_review.current_match(p_round_id,p_target),false)
   OR unified_peer_review.attendance_added(p_round_id,p_actor)
   OR unified_peer_review.attendance_added(p_round_id,p_target)
$function$;

-- A report that was already filed can still be corrected or supplemented.
CREATE FUNCTION unified_peer_review.report_allowed(p_round_id uuid,p_actor uuid,p_target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT unified_peer_review.pair_allowed(p_round_id,p_actor,p_target)
   OR EXISTS(SELECT 1 FROM private.round_peer_reports rp
     WHERE rp.round_id=p_round_id AND rp.reporter_id=p_actor AND rp.reviewee_id=p_target)
$function$;

-- NULL outside a published group: the page then keeps the whole-activity wording.
CREATE FUNCTION unified_peer_review.group_size(p_round_id uuid,p_member_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT cardinality(matching_publication.member_ids(r.member_a_id,r.member_b_id,r.group_members))
 FROM public.match_results r
 WHERE unified_peer_review.group_scoped(p_round_id) AND r.id=unified_peer_review.current_match(p_round_id,p_member_id)
$function$;

REVOKE ALL ON FUNCTION unified_peer_review.group_scoped(uuid),unified_peer_review.attendance_added(uuid,uuid),
 unified_peer_review.pair_allowed(uuid,uuid,uuid),unified_peer_review.report_allowed(uuid,uuid,uuid),
 unified_peer_review.group_size(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION unified_peer_review.can_request_no_match(p_round_id uuid,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT unified_peer_review.policy(p_round_id)='unified_v2' AND private.peer_participant_eligible(p_round_id,p_member_id)
   AND EXISTS(SELECT 1 FROM private.round_peer_review_settings s WHERE s.round_id=p_round_id AND private.peer_effective_opened_at(s) IS NOT NULL)
   AND EXISTS(SELECT 1 FROM private.round_peer_review_participants p WHERE p.round_id=p_round_id AND p.member_id<>p_member_id
     AND private.peer_participant_eligible(p_round_id,p.member_id)
     AND unified_peer_review.pair_allowed(p_round_id,p_member_id,p.member_id))
$function$;

-- Patch exact predicates in the live definitions. Each fragment must occur
-- exactly once; a changed baseline aborts the whole migration.
CREATE FUNCTION pg_temp.patch_once(p_function regprocedure,p_edits text[])
RETURNS void LANGUAGE plpgsql AS $function$
DECLARE d text:=pg_get_functiondef(p_function); i integer;
BEGIN
 FOR i IN 1..array_length(p_edits,1) LOOP
   IF length(d)-length(replace(d,p_edits[i][1],''))<>length(p_edits[i][1]) THEN
     RAISE EXCEPTION 'REVIEW_GROUP_BASELINE_CHANGED: % edit %',p_function,i;
   END IF;
   d:=replace(d,p_edits[i][1],p_edits[i][2]);
 END LOOP;
 EXECUTE d;
END;
$function$;

-- Every player writer locks the pair first, so stale pages and direct calls
-- cannot reach another group. Scores and no-match requests are stricter below.
SELECT pg_temp.patch_once('private.peer_lock_pair(uuid,uuid,uuid)',ARRAY[
 [$old$OR NOT private.peer_participant_eligible(p_round_id,p_target) THEN
    RAISE EXCEPTION 'PEER_NOT_ELIGIBLE' USING ERRCODE='42501';
  END IF;$old$,
  $new$OR NOT private.peer_participant_eligible(p_round_id,p_target) THEN
    RAISE EXCEPTION 'PEER_NOT_ELIGIBLE' USING ERRCODE='42501';
  END IF;
  IF NOT unified_peer_review.report_allowed(p_round_id,p_actor,p_target) THEN
    RAISE EXCEPTION 'PEER_NOT_IN_GROUP' USING ERRCODE='42501';
  END IF;$new$]]);
SELECT pg_temp.patch_once('public.player_save_round_peer_review(uuid,uuid,numeric,text,integer)',ARRAY[
 ['SELECT * INTO v_before FROM private.round_peer_reviews',
  $new$IF NOT unified_peer_review.pair_allowed(p_round_id,v_player,p_reviewee_id) THEN
    RAISE EXCEPTION 'PEER_NOT_IN_GROUP' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_before FROM private.round_peer_reviews$new$]]);
SELECT pg_temp.patch_once('unified_peer_review.submit_no_match_request(uuid,uuid,text,uuid,boolean)',ARRAY[
 ['SELECT * INTO v_existing FROM private.peer_no_match_requests WHERE round_id=p_round_id AND requester_id=v_member AND target_member_id=p_target_member_id;',
  $new$IF NOT unified_peer_review.pair_allowed(p_round_id,v_member,p_target_member_id) THEN
   RAISE EXCEPTION 'PEER_NOT_IN_GROUP' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_existing FROM private.peer_no_match_requests WHERE round_id=p_round_id AND requester_id=v_member AND target_member_id=p_target_member_id;$new$]]);

-- A player whose whole group can no longer be reviewed owes nothing.
SELECT pg_temp.patch_once('registration_review_gate.requirement(uuid,uuid)',ARRAY[
 [$old$AND private.peer_participant_eligible(p_round_id,p.member_id)) THEN v_state:='no_target';$old$,
  $new$AND private.peer_participant_eligible(p_round_id,p.member_id)
        AND unified_peer_review.pair_allowed(p_round_id,p_member_id,p.member_id)) THEN v_state:='no_target';$new$]]);

SELECT pg_temp.patch_once('public.player_list_round_peer_review_events()',ARRAY[
 ['private.peer_participant_eligible(r.id,pp.member_id))',
  'private.peer_participant_eligible(r.id,pp.member_id) AND unified_peer_review.pair_allowed(r.id,v_player,pp.member_id))']]);

-- Own earlier records keep their names. A score for someone outside the group
-- stays readable but can no longer be edited.
SELECT pg_temp.patch_once('public.player_get_round_peer_reviews(uuid,text,integer,integer)',ARRAY[
 [$old$NULLIF(btrim(i.nickname),'') nickname$old$,
  $new$NULLIF(btrim(i.nickname),'') nickname,
      unified_peer_review.attendance_added(p_round_id,p.member_id) attendance_added$new$],
 [$old$AND (COALESCE(p_search,'')='' OR$old$,
  $new$AND unified_peer_review.pair_allowed(p_round_id,v_player,p.member_id)
      AND (COALESCE(p_search,'')='' OR$new$],
 ['ORDER BY page.full_name,page.member_id','ORDER BY page.attendance_added,page.full_name,page.member_id'],
 ['ORDER BY full_name,member_id LIMIT','ORDER BY attendance_added,full_name,member_id LIMIT'],
 ['IS NOT NULL AND private.peer_participant_eligible(p_round_id,p.member_id)),',
  'IS NOT NULL AND private.peer_participant_eligible(p_round_id,p.member_id) AND unified_peer_review.pair_allowed(p_round_id,v_player,p.member_id)),'],
 [$old$'can_review',t.visible AND$old$,
  $new$'can_review',t.visible AND unified_peer_review.pair_allowed(p_round_id,v_player,t.member_id) AND$new$],
 [$old$'can_report',t.visible$old$,
  $new$'can_report',t.visible AND unified_peer_review.report_allowed(p_round_id,v_player,t.member_id)$new$],
 [$old$RETURN jsonb_build_object('review_policy',$old$,
  $new$RETURN jsonb_build_object('group_size',unified_peer_review.group_size(p_round_id,v_player),'review_policy',$new$]]);
DROP FUNCTION pg_temp.patch_once(regprocedure,text[]);

NOTIFY pgrst,'reload schema';
COMMIT;
