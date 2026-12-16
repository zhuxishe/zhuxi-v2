-- Activities created after this migration require a written comment of at least
-- 20 characters with every score. Every existing activity (including drafts)
-- keeps optional comments. No review, setting or score is rewritten.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='2min';

-- The zero default is the frozen rule for all existing rounds.
ALTER TABLE private.round_review_versions ADD COLUMN comment_min_length smallint NOT NULL DEFAULT 0
 CHECK(comment_min_length IN(0,20));

CREATE OR REPLACE FUNCTION unified_peer_review.freeze_policy()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $function$
BEGIN
 IF TG_OP='DELETE' OR NEW.round_id IS DISTINCT FROM OLD.round_id OR NEW.review_system IS DISTINCT FROM OLD.review_system
   OR NEW.comment_min_length IS DISTINCT FROM OLD.comment_min_length THEN
   RAISE EXCEPTION 'PEER_POLICY_IMMUTABLE' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION unified_peer_review.track_round()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
BEGIN
 IF TG_OP='INSERT' THEN
   INSERT INTO private.round_review_versions(round_id,review_system,automatic_window,comment_min_length)
   VALUES(NEW.id,'unified_v2',true,20);
 END IF;
 PERFORM unified_peer_review.initialize_round(NEW.id);
 RETURN NEW;
END;
$function$;

CREATE FUNCTION unified_peer_review.comment_min_length(p_round_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT COALESCE((SELECT comment_min_length FROM private.round_review_versions WHERE round_id=p_round_id),0)::integer
$function$;
-- Matches JavaScript String.trim() followed by a code-point count.
CREATE FUNCTION unified_peer_review.comment_length(p_comment text)
RETURNS integer LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT char_length(btrim(COALESCE(p_comment,''),
  E' \t\n\u000B\f\r                 　﻿'))
$function$;
REVOKE ALL ON FUNCTION unified_peer_review.comment_min_length(uuid),unified_peer_review.comment_length(text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.peer_settings_json(p_round_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT unified_peer_review.legacy_settings_json(p_round_id)||jsonb_build_object(
   'review_system',CASE WHEN unified_peer_review.is_unified(p_round_id) THEN 'unified' ELSE 'legacy' END,
   'review_policy',unified_peer_review.policy(p_round_id),
   'comment_min_length',unified_peer_review.comment_min_length(p_round_id))
$function$;

-- Every score writer ends in this function, so one check covers first saves,
-- edits, late submissions and combined score/report submissions. Report-only
-- submissions never reach it.
DO $patch$
DECLARE d text; needle text;
BEGIN
 d:=pg_get_functiondef('public.player_save_round_peer_review(uuid,uuid,numeric,text,integer)'::regprocedure);
 needle:=$needle$IF char_length(COALESCE(p_comment,''))>500 THEN RAISE EXCEPTION 'PEER_COMMENT_INVALID' USING ERRCODE='22023'; END IF;$needle$;
 IF position(needle IN d)=0 THEN RAISE EXCEPTION 'PEER_COMMENT_SAVE_BASELINE_CHANGED'; END IF;
 EXECUTE replace(d,needle,needle||$replace$
  IF unified_peer_review.comment_length(p_comment)<unified_peer_review.comment_min_length(p_round_id) THEN
    RAISE EXCEPTION 'PEER_COMMENT_TOO_SHORT' USING ERRCODE='22023'; END IF;$replace$);
 d:=pg_get_functiondef('registration_review_gate.blockers(uuid,uuid)'::regprocedure);
 needle:=$needle$'review_href',d.value->>'review_href'$needle$;
 IF position(needle IN d)=0 THEN RAISE EXCEPTION 'PEER_COMMENT_GATE_BASELINE_CHANGED'; END IF;
 EXECUTE replace(d,needle,needle||$replace$,'comment_min_length',unified_peer_review.comment_min_length(r.id)$replace$);
END;
$patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
