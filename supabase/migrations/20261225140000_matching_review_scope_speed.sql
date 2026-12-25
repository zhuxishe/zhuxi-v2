-- Same rule as 20261225120000, read faster. The readers asked pair_allowed for
-- every participant and several times per page. They now resolve the player's
-- own targets once and check eligibility only for those people.
-- No rule, permission, stored record or writer changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='2min';

-- NULL means the whole activity: not a grouped activity, or a player whom
-- staff added without a group. Must agree with pair_allowed for every pair.
CREATE FUNCTION unified_peer_review.review_targets(p_round_id uuid,p_member_id uuid)
RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_match uuid;
BEGIN
 IF NOT unified_peer_review.group_scoped(p_round_id) THEN RETURN NULL; END IF;
 v_match:=unified_peer_review.current_match(p_round_id,p_member_id);
 IF v_match IS NULL AND unified_peer_review.attendance_added(p_round_id,p_member_id) THEN RETURN NULL; END IF;
 RETURN ARRAY(
   SELECT a.member_id FROM matching_publication.active_assignments a
     WHERE a.round_id=p_round_id AND a.result_id=v_match
       AND unified_peer_review.current_match(p_round_id,a.member_id)=v_match
   UNION
   SELECT p.member_id FROM private.round_peer_review_participants p
     WHERE p.round_id=p_round_id AND p.included AND p.source='manual'
       AND unified_peer_review.attendance_added(p_round_id,p.member_id));
END;
$function$;
REVOKE ALL ON FUNCTION unified_peer_review.review_targets(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The uncorrelated subquery runs once per statement, not once per participant.
CREATE OR REPLACE FUNCTION unified_peer_review.can_request_no_match(p_round_id uuid,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT unified_peer_review.policy(p_round_id)='unified_v2' AND private.peer_participant_eligible(p_round_id,p_member_id)
   AND EXISTS(SELECT 1 FROM private.round_peer_review_settings s WHERE s.round_id=p_round_id AND private.peer_effective_opened_at(s) IS NOT NULL)
   AND EXISTS(SELECT 1 FROM private.round_peer_review_participants p WHERE p.round_id=p_round_id AND p.member_id<>p_member_id
     AND COALESCE(p.member_id=ANY((SELECT unified_peer_review.review_targets(p_round_id,p_member_id))::uuid[]),true)
     AND private.peer_participant_eligible(p_round_id,p.member_id))
$function$;

DO $patch$
DECLARE v_edit text[]; d text; v_hits integer;
BEGIN
 FOREACH v_edit SLICE 1 IN ARRAY ARRAY[
  ['registration_review_gate.requirement(uuid,uuid)','unified_peer_review.pair_allowed(p_round_id,p_member_id,p.member_id)',
   'COALESCE(p.member_id=ANY((SELECT unified_peer_review.review_targets(p_round_id,p_member_id))::uuid[]),true)','1'],
  ['public.player_list_round_peer_review_events()','unified_peer_review.pair_allowed(r.id,v_player,pp.member_id)',
   'COALESCE(pp.member_id=ANY((SELECT unified_peer_review.review_targets(r.id,v_player))::uuid[]),true)','1'],
  ['public.player_get_round_peer_reviews(uuid,text,integer,integer)','unified_peer_review.pair_allowed(p_round_id,v_player,p.member_id)',
   'COALESCE(p.member_id=ANY(v_targets),true)','2'],
  ['public.player_get_round_peer_reviews(uuid,text,integer,integer)','unified_peer_review.pair_allowed(p_round_id,v_player,t.member_id)',
   'COALESCE(t.member_id=ANY(v_targets),true)','1'],
  ['public.player_get_round_peer_reviews(uuid,text,integer,integer)','v_history_targets jsonb; v_eligible boolean;',
   'v_history_targets jsonb; v_eligible boolean; v_targets uuid[];','1'],
  ['public.player_get_round_peer_reviews(uuid,text,integer,integer)','  v_eligible := private.peer_participant_eligible(p_round_id,v_player);',
   E'  v_eligible := private.peer_participant_eligible(p_round_id,v_player);\n  v_targets := unified_peer_review.review_targets(p_round_id,v_player);','1']
 ] LOOP
  d:=pg_get_functiondef(v_edit[1]::regprocedure);
  v_hits:=(length(d)-length(replace(d,v_edit[2],'')))/length(v_edit[2]);
  IF v_hits<>v_edit[4]::integer THEN RAISE EXCEPTION 'REVIEW_SCOPE_SPEED_BASELINE_CHANGED: % (%)',v_edit[1],v_hits; END IF;
  EXECUTE replace(d,v_edit[2],v_edit[3]);
 END LOOP;
END;
$patch$;

NOTIFY pgrst,'reload schema';
COMMIT;
