-- Activities created after this migration collect an optional 1-5 star
-- satisfaction rating of the activity itself. A matching activity also lets a
-- player declare that the group never met. Every existing activity (including
-- drafts) stays as it is. No review, setting, score or requirement is rewritten.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='2min';

DO $dependencies$
BEGIN
 IF to_regprocedure('unified_peer_review.current_match(uuid,uuid)') IS NULL
   OR to_regprocedure('unified_peer_review.comment_length(text)') IS NULL
   OR to_regprocedure('private.peer_participant_eligible(uuid,uuid)') IS NULL
   OR to_regprocedure('private.member_master_is_super_admin()') IS NULL
   OR to_regprocedure('registration_review_gate.requirement(uuid,uuid)') IS NULL THEN
   RAISE EXCEPTION 'SATISFACTION_DEPENDENCIES_MISSING';
 END IF;
END;
$dependencies$;

-- The false default is the frozen rule for all existing rounds.
ALTER TABLE private.round_review_versions ADD COLUMN satisfaction_enabled boolean NOT NULL DEFAULT false;

CREATE SCHEMA activity_satisfaction AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA activity_satisfaction FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA activity_satisfaction TO authenticated;

CREATE TABLE private.round_satisfaction (
 round_id uuid NOT NULL REFERENCES public.match_rounds(id),
 member_id uuid NOT NULL REFERENCES public.members(id),
 outcome text NOT NULL CHECK(outcome IN('rated','not_played')),
 stars smallint CHECK(stars BETWEEN 1 AND 5),
 tags text[] NOT NULL DEFAULT '{}',
 note text NOT NULL DEFAULT '' CHECK(char_length(note)<=200),
 reason text CHECK(reason IN('schedule','other_notice','other_noshow','self_notice','self_noshow','other')),
 named_member_ids uuid[] NOT NULL DEFAULT '{}',
 result_id uuid,
 decision text CHECK(decision IN('exempt','rejected')),
 decided_at timestamptz,decided_by uuid REFERENCES public.admin_users(id),decided_by_name text,
 decision_reason text CHECK(char_length(decision_reason)<=500),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(round_id,member_id),
 CHECK((outcome='rated' AND stars IS NOT NULL AND reason IS NULL AND named_member_ids='{}' AND result_id IS NULL AND decision IS NULL)
   OR (outcome='not_played' AND stars IS NULL AND reason IS NOT NULL AND tags='{}' AND result_id IS NOT NULL)),
 CHECK((decision IS NULL AND decided_at IS NULL) OR (decision IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX round_satisfaction_member_idx ON private.round_satisfaction(member_id);
CREATE TABLE private.round_satisfaction_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 round_id uuid NOT NULL REFERENCES public.match_rounds(id),member_id uuid NOT NULL REFERENCES public.members(id),
 action text NOT NULL CHECK(action IN('rated','not_played','decided')),
 actor_member_id uuid,actor_admin_id uuid,actor_admin_name text,reason text,
 before_values jsonb NOT NULL DEFAULT '{}'::jsonb,after_values jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX round_satisfaction_audit_subject_idx ON private.round_satisfaction_audit(round_id,member_id,id DESC);
ALTER TABLE private.round_satisfaction ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.round_satisfaction_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.round_satisfaction,private.round_satisfaction_audit FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE private.round_satisfaction_audit_id_seq FROM PUBLIC,anon,authenticated,service_role;

-- New rounds opt in when they are created; the flag can never change later.
DO $patch$
DECLARE d text; needle text;
BEGIN
 d:=pg_get_functiondef('unified_peer_review.freeze_policy()'::regprocedure);
 needle:='OR NEW.comment_min_length IS DISTINCT FROM OLD.comment_min_length';
 IF position(needle IN d)=0 THEN RAISE EXCEPTION 'SATISFACTION_FREEZE_BASELINE_CHANGED'; END IF;
 EXECUTE replace(d,needle,needle||' OR NEW.satisfaction_enabled IS DISTINCT FROM OLD.satisfaction_enabled');
 d:=pg_get_functiondef('unified_peer_review.track_round()'::regprocedure);
 needle:='(round_id,review_system,automatic_window,comment_min_length)';
 IF position(needle IN d)=0 OR position($v$VALUES(NEW.id,'unified_v2',true,20)$v$ IN d)=0 THEN
   RAISE EXCEPTION 'SATISFACTION_TRACK_BASELINE_CHANGED'; END IF;
 EXECUTE replace(replace(d,needle,'(round_id,review_system,automatic_window,comment_min_length,satisfaction_enabled)'),
   $v$VALUES(NEW.id,'unified_v2',true,20)$v$,$v$VALUES(NEW.id,'unified_v2',true,20,true)$v$);
END;
$patch$;

CREATE FUNCTION activity_satisfaction.kind(p_round_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT CASE r.purpose WHEN 'matching' THEN 'matching' WHEN 'registration' THEN 'event' END
 FROM public.match_rounds r WHERE r.id=p_round_id AND r.deleted_at IS NULL
$function$;
CREATE FUNCTION activity_satisfaction.enabled(p_round_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT activity_satisfaction.kind(p_round_id) IS NOT NULL AND EXISTS(SELECT 1 FROM private.round_review_versions v
   WHERE v.round_id=p_round_id AND v.satisfaction_enabled AND v.review_system='unified_v2')
$function$;
-- Follows the peer review window exactly: closed or paused reviews close this too.
CREATE FUNCTION activity_satisfaction.can_submit(p_round_id uuid,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT activity_satisfaction.enabled(p_round_id) AND COALESCE((SELECT s.enabled AND s.roster_confirmed
   AND now()>=s.opens_at AND now()<s.closes_at AND private.peer_participant_eligible(p_round_id,p_member_id)
   FROM private.round_peer_review_settings s WHERE s.round_id=p_round_id),false)
$function$;
-- The other members of the player's currently published group.
CREATE FUNCTION activity_satisfaction.group_ids(p_round_id uuid,p_member_id uuid)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT COALESCE((SELECT array_agg(g.id ORDER BY g.id)
   FROM public.match_results r CROSS JOIN LATERAL unnest(matching_publication.member_ids(r.member_a_id,r.member_b_id,r.group_members)) AS g(id)
   WHERE r.id=unified_peer_review.current_match(p_round_id,p_member_id) AND g.id<>p_member_id),'{}'::uuid[])
$function$;
CREATE FUNCTION activity_satisfaction.declared_not_played(p_round_id uuid,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT EXISTS(SELECT 1 FROM private.round_satisfaction s
   WHERE s.round_id=p_round_id AND s.member_id=p_member_id AND s.outcome='not_played')
$function$;
-- The review debt is lifted once staff confirm it, or automatically once every
-- member of the same published group has declared that the group never met.
CREATE FUNCTION activity_satisfaction.review_exempt(p_round_id uuid,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT EXISTS(SELECT 1 FROM private.round_satisfaction mine
   WHERE mine.round_id=p_round_id AND mine.member_id=p_member_id AND mine.outcome='not_played'
     AND mine.decision IS DISTINCT FROM 'rejected' AND (mine.decision='exempt' OR (
       mine.result_id=unified_peer_review.current_match(p_round_id,p_member_id)
       AND cardinality(activity_satisfaction.group_ids(p_round_id,p_member_id))>0
       AND NOT EXISTS(SELECT 1 FROM unnest(activity_satisfaction.group_ids(p_round_id,p_member_id)) AS other(id)
         WHERE NOT EXISTS(SELECT 1 FROM private.round_satisfaction theirs WHERE theirs.round_id=p_round_id
           AND theirs.member_id=other.id AND theirs.outcome='not_played' AND theirs.result_id=mine.result_id)))))
$function$;
CREATE FUNCTION activity_satisfaction.tag_allowed(p_kind text,p_tags text[])
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $function$
 SELECT p_tags IS NOT NULL AND cardinality(p_tags)<=5
   AND cardinality(p_tags)=(SELECT count(DISTINCT t) FROM unnest(p_tags) AS t)
   AND p_tags<@CASE p_kind WHEN 'event' THEN ARRAY['content','organization','atmosphere','venue','value']
     WHEN 'matching' THEN ARRAY['script','schedule','partner','contact'] ELSE '{}'::text[] END
$function$;

CREATE FUNCTION activity_satisfaction.record_json(p_row private.round_satisfaction)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT jsonb_build_object('outcome',p_row.outcome,'stars',p_row.stars,'tags',to_jsonb(p_row.tags),'note',p_row.note,
   'reason',p_row.reason,'named_member_ids',to_jsonb(p_row.named_member_ids),'decision',p_row.decision,
   'version',p_row.version,'updated_at',p_row.updated_at)
$function$;
CREATE FUNCTION activity_satisfaction.player_state(p_round_id uuid,p_member_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT jsonb_build_object('enabled',true,'kind',activity_satisfaction.kind(p_round_id),
   'can_submit',activity_satisfaction.can_submit(p_round_id,p_member_id),
   'can_declare_not_played',activity_satisfaction.kind(p_round_id)='matching'
     AND unified_peer_review.current_match(p_round_id,p_member_id) IS NOT NULL,
   'group',COALESCE((SELECT jsonb_agg(jsonb_build_object('member_id',g.id,
       'full_name',COALESCE(NULLIF(btrim(i.full_name),''),'未填写姓名'),'nickname',NULLIF(btrim(i.nickname),'')) ORDER BY g.id)
     FROM unnest(activity_satisfaction.group_ids(p_round_id,p_member_id)) AS g(id)
     LEFT JOIN public.member_identity i ON i.member_id=g.id),'[]'::jsonb),
   'record',(SELECT activity_satisfaction.record_json(s) FROM private.round_satisfaction s
     WHERE s.round_id=p_round_id AND s.member_id=p_member_id),
   'review_exempt',activity_satisfaction.review_exempt(p_round_id,p_member_id))
$function$;

CREATE FUNCTION activity_satisfaction.player_get(p_round_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_player uuid:=private.peer_current_player();
BEGIN
 IF NOT activity_satisfaction.enabled(p_round_id) OR NOT EXISTS(SELECT 1 FROM private.round_peer_review_participants
   WHERE round_id=p_round_id AND member_id=v_player) THEN RETURN jsonb_build_object('enabled',false); END IF;
 RETURN activity_satisfaction.player_state(p_round_id,v_player);
END;
$function$;
CREATE FUNCTION public.player_get_activity_satisfaction(p_round_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT activity_satisfaction.player_get(p_round_id)
$function$;

-- Shared guard for both player writers: window, row lock, version and the lock
-- that a staff decision places on a not-played declaration.
CREATE FUNCTION activity_satisfaction.lock_for_write(p_round_id uuid,p_member_id uuid,p_expected_version integer)
RETURNS private.round_satisfaction LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_row private.round_satisfaction;
BEGIN
 IF NOT activity_satisfaction.enabled(p_round_id) THEN RAISE EXCEPTION 'PEER_SATISFACTION_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('activity-satisfaction:'||p_round_id::text||':'||p_member_id::text,0));
 IF NOT activity_satisfaction.can_submit(p_round_id,p_member_id) THEN RAISE EXCEPTION 'PEER_SATISFACTION_CLOSED' USING ERRCODE='55000'; END IF;
 SELECT * INTO v_row FROM private.round_satisfaction WHERE round_id=p_round_id AND member_id=p_member_id FOR UPDATE;
 IF COALESCE(v_row.version,0)<>COALESCE(p_expected_version,-1) THEN RAISE EXCEPTION 'PEER_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
 IF v_row.decision IS NOT NULL THEN RAISE EXCEPTION 'PEER_SATISFACTION_LOCKED' USING ERRCODE='55000'; END IF;
 RETURN v_row;
END;
$function$;

CREATE FUNCTION activity_satisfaction.save_rating(p_round_id uuid,p_stars integer,p_tags text[],p_note text,p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_player uuid:=private.peer_current_player(); v_before private.round_satisfaction; v_after private.round_satisfaction;
 v_tags text[]:=COALESCE(p_tags,'{}'::text[]); v_note text:=btrim(COALESCE(p_note,''));
BEGIN
 v_before:=activity_satisfaction.lock_for_write(p_round_id,v_player,p_expected_version);
 IF p_stars IS NULL OR p_stars NOT BETWEEN 1 AND 5 OR char_length(v_note)>200
   OR NOT activity_satisfaction.tag_allowed(activity_satisfaction.kind(p_round_id),v_tags) THEN
   RAISE EXCEPTION 'PEER_SATISFACTION_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO private.round_satisfaction(round_id,member_id,outcome,stars,tags,note)
 VALUES(p_round_id,v_player,'rated',p_stars,v_tags,v_note)
 ON CONFLICT(round_id,member_id) DO UPDATE SET outcome='rated',stars=EXCLUDED.stars,tags=EXCLUDED.tags,note=EXCLUDED.note,
   reason=NULL,named_member_ids='{}',result_id=NULL,version=private.round_satisfaction.version+1,updated_at=clock_timestamp()
 RETURNING * INTO v_after;
 INSERT INTO private.round_satisfaction_audit(round_id,member_id,action,actor_member_id,before_values,after_values)
 VALUES(p_round_id,v_player,'rated',v_player,CASE WHEN v_before.round_id IS NULL THEN '{}'::jsonb ELSE to_jsonb(v_before) END,to_jsonb(v_after));
 RETURN activity_satisfaction.player_state(p_round_id,v_player);
END;
$function$;
CREATE FUNCTION public.player_save_activity_satisfaction(p_round_id uuid,p_stars integer,p_tags text[] DEFAULT '{}',
 p_note text DEFAULT '',p_expected_version integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $function$
 SELECT activity_satisfaction.save_rating(p_round_id,p_stars,p_tags,p_note,p_expected_version)
$function$;

-- A reason that blames someone, admits fault or is "other" needs a written
-- explanation of at least 10 characters. A pair names the partner implicitly;
-- a larger group must say which members did not come.
CREATE FUNCTION activity_satisfaction.declare_not_played(p_round_id uuid,p_reason text,p_note text,p_member_ids uuid[],p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_player uuid:=private.peer_current_player(); v_before private.round_satisfaction; v_after private.round_satisfaction;
 v_note text:=btrim(COALESCE(p_note,'')); v_result uuid; v_group uuid[]; v_named uuid[]:=COALESCE(p_member_ids,'{}'::uuid[]);
BEGIN
 v_before:=activity_satisfaction.lock_for_write(p_round_id,v_player,p_expected_version);
 v_result:=unified_peer_review.current_match(p_round_id,v_player);
 IF activity_satisfaction.kind(p_round_id)<>'matching' OR v_result IS NULL THEN
   RAISE EXCEPTION 'PEER_NOT_ELIGIBLE' USING ERRCODE='42501'; END IF;
 v_group:=activity_satisfaction.group_ids(p_round_id,v_player);
 IF p_reason IS NULL OR p_reason NOT IN('schedule','other_notice','other_noshow','self_notice','self_noshow','other')
   OR char_length(v_note)>200 THEN RAISE EXCEPTION 'PEER_SATISFACTION_INVALID' USING ERRCODE='22023'; END IF;
 IF p_reason IN('other_noshow','self_notice','self_noshow','other') AND unified_peer_review.comment_length(v_note)<10 THEN
   RAISE EXCEPTION 'PEER_SATISFACTION_NOTE_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_reason NOT IN('other_notice','other_noshow') THEN v_named:='{}'::uuid[];
 ELSIF cardinality(v_group)=1 THEN v_named:=v_group;
 ELSIF cardinality(v_named)=0 OR NOT v_named<@v_group
   OR cardinality(v_named)<>(SELECT count(DISTINCT id) FROM unnest(v_named) AS named(id)) THEN
   RAISE EXCEPTION 'PEER_SATISFACTION_MEMBER_REQUIRED' USING ERRCODE='22023';
 END IF;
 INSERT INTO private.round_satisfaction(round_id,member_id,outcome,note,reason,named_member_ids,result_id)
 VALUES(p_round_id,v_player,'not_played',v_note,p_reason,v_named,v_result)
 ON CONFLICT(round_id,member_id) DO UPDATE SET outcome='not_played',stars=NULL,tags='{}',note=EXCLUDED.note,reason=EXCLUDED.reason,
   named_member_ids=EXCLUDED.named_member_ids,result_id=EXCLUDED.result_id,
   version=private.round_satisfaction.version+1,updated_at=clock_timestamp()
 RETURNING * INTO v_after;
 INSERT INTO private.round_satisfaction_audit(round_id,member_id,action,actor_member_id,before_values,after_values)
 VALUES(p_round_id,v_player,'not_played',v_player,CASE WHEN v_before.round_id IS NULL THEN '{}'::jsonb ELSE to_jsonb(v_before) END,to_jsonb(v_after));
 RETURN activity_satisfaction.player_state(p_round_id,v_player);
END;
$function$;
CREATE FUNCTION public.player_declare_activity_not_played(p_round_id uuid,p_reason text,p_note text DEFAULT '',
 p_member_ids uuid[] DEFAULT '{}',p_expected_version integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $function$
 SELECT activity_satisfaction.declare_not_played(p_round_id,p_reason,p_note,p_member_ids,p_expected_version)
$function$;

-- Staff see totals and anonymous opinions. Only a super administrator sees who
-- gave which stars. A not-played declaration always shows its member, because
-- staff have to contact the group before deciding.
CREATE FUNCTION activity_satisfaction.admin_get(p_round_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_super boolean; v_ratings jsonb; v_not_played jsonb; v_summary jsonb; v_tags jsonb;
BEGIN
 PERFORM private.peer_current_admin();
 IF NOT activity_satisfaction.enabled(p_round_id) THEN RETURN jsonb_build_object('enabled',false); END IF;
 v_super:=private.member_master_is_super_admin();
 WITH rated AS MATERIALIZED (SELECT s.* FROM private.round_satisfaction s JOIN public.members m ON m.id=s.member_id
   WHERE s.round_id=p_round_id AND s.outcome='rated' AND m.anonymized_at IS NULL AND NOT m.is_test)
 SELECT jsonb_build_object('rated_count',count(*),'average',round(avg(stars),2),'low_count',count(*) FILTER(WHERE stars<=2),
     'distribution',jsonb_build_object('1',count(*) FILTER(WHERE stars=1),'2',count(*) FILTER(WHERE stars=2),
       '3',count(*) FILTER(WHERE stars=3),'4',count(*) FILTER(WHERE stars=4),'5',count(*) FILTER(WHERE stars=5))),
   COALESCE(jsonb_agg(jsonb_build_object('stars',stars,'tags',to_jsonb(tags),'note',note)
     || CASE WHEN v_super THEN jsonb_build_object('member_id',member_id,'updated_at',updated_at,
       'full_name',(SELECT COALESCE(NULLIF(btrim(i.full_name),''),'未填写姓名') FROM public.member_identity i WHERE i.member_id=rated.member_id))
       ELSE '{}'::jsonb END ORDER BY stars,md5(member_id::text||p_round_id::text)),'[]'::jsonb)
 INTO v_summary,v_ratings FROM rated;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('tag',t.tag,'praise_count',t.praise,'improve_count',t.improve) ORDER BY t.praise+t.improve DESC,t.tag),'[]'::jsonb)
 INTO v_tags FROM (SELECT tag,count(*) FILTER(WHERE s.stars>=4) praise,count(*) FILTER(WHERE s.stars<=3) improve
   FROM private.round_satisfaction s JOIN public.members m ON m.id=s.member_id CROSS JOIN LATERAL unnest(s.tags) AS tag
   WHERE s.round_id=p_round_id AND s.outcome='rated' AND m.anonymized_at IS NULL AND NOT m.is_test GROUP BY tag) t;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('member_id',s.member_id,
     'full_name',COALESCE(NULLIF(btrim(i.full_name),''),'未填写姓名'),'nickname',NULLIF(btrim(i.nickname),''),
     'reason',s.reason,'note',s.note,'result_id',s.result_id,
     'named',COALESCE((SELECT jsonb_agg(COALESCE(NULLIF(btrim(n.full_name),''),'未填写姓名') ORDER BY named.id)
       FROM unnest(s.named_member_ids) AS named(id) LEFT JOIN public.member_identity n ON n.member_id=named.id),'[]'::jsonb),
     'group',COALESCE((SELECT jsonb_agg(jsonb_build_object('full_name',COALESCE(NULLIF(btrim(g.full_name),''),'未填写姓名'),
         'declared',EXISTS(SELECT 1 FROM private.round_satisfaction o WHERE o.round_id=p_round_id AND o.member_id=other.id
           AND o.outcome='not_played' AND o.result_id=s.result_id)) ORDER BY other.id)
       FROM unnest(activity_satisfaction.group_ids(p_round_id,s.member_id)) AS other(id)
       LEFT JOIN public.member_identity g ON g.member_id=other.id),'[]'::jsonb),
     'status',COALESCE(s.decision,CASE WHEN activity_satisfaction.review_exempt(p_round_id,s.member_id) THEN 'auto_exempt' ELSE 'pending' END),
     'decision_reason',s.decision_reason,'decided_by_name',s.decided_by_name,'decided_at',s.decided_at,
     'version',s.version,'updated_at',s.updated_at) ORDER BY s.result_id,s.updated_at,s.member_id),'[]'::jsonb)
 INTO v_not_played FROM private.round_satisfaction s JOIN public.members m ON m.id=s.member_id
 LEFT JOIN public.member_identity i ON i.member_id=s.member_id
 WHERE s.round_id=p_round_id AND s.outcome='not_played' AND m.anonymized_at IS NULL AND NOT m.is_test;
 RETURN v_summary||jsonb_build_object('enabled',true,'kind',activity_satisfaction.kind(p_round_id),'can_view_names',v_super,
   'participant_count',(SELECT count(*) FROM private.round_peer_review_participants p
     WHERE p.round_id=p_round_id AND private.peer_participant_eligible(p_round_id,p.member_id)),
   'tags',v_tags,'ratings',v_ratings,'not_played',v_not_played);
END;
$function$;
CREATE FUNCTION public.admin_get_activity_satisfaction(p_round_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT activity_satisfaction.admin_get(p_round_id)
$function$;

CREATE FUNCTION activity_satisfaction.admin_decide(p_round_id uuid,p_member_id uuid,p_decision text,p_expected_version integer,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_admin uuid; v_name text; v_before private.round_satisfaction; v_after private.round_satisfaction;
BEGIN
 PERFORM private.peer_lock_admin();v_admin:=private.peer_current_admin();
 PERFORM private.peer_require_reason(p_reason);
 IF p_decision IS NULL OR p_decision NOT IN('exempt','rejected') THEN RAISE EXCEPTION 'PEER_SATISFACTION_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_before FROM private.round_satisfaction WHERE round_id=p_round_id AND member_id=p_member_id FOR UPDATE;
 IF NOT FOUND OR v_before.outcome<>'not_played' THEN RAISE EXCEPTION 'PEER_SATISFACTION_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 IF p_expected_version IS NULL OR v_before.version<>p_expected_version THEN RAISE EXCEPTION 'PEER_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
 SELECT name INTO v_name FROM public.admin_users WHERE id=v_admin;
 UPDATE private.round_satisfaction SET decision=p_decision,decided_at=clock_timestamp(),decided_by=v_admin,decided_by_name=v_name,
   decision_reason=btrim(p_reason),version=version+1,updated_at=clock_timestamp()
 WHERE round_id=p_round_id AND member_id=p_member_id RETURNING * INTO v_after;
 INSERT INTO private.round_satisfaction_audit(round_id,member_id,action,actor_admin_id,actor_admin_name,reason,before_values,after_values)
 VALUES(p_round_id,p_member_id,'decided',v_admin,v_name,btrim(p_reason),to_jsonb(v_before),to_jsonb(v_after));
 -- No score, pair relationship, penalty or notification is written here.
 RETURN jsonb_build_object('decision',v_after.decision,'version',v_after.version);
END;
$function$;
CREATE FUNCTION public.admin_decide_activity_not_played(p_round_id uuid,p_member_id uuid,p_decision text,p_expected_version integer,p_reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $function$
 SELECT activity_satisfaction.admin_decide(p_round_id,p_member_id,p_decision,p_expected_version,p_reason)
$function$;

-- The review debt and the home reminder learn about not-played declarations.
DO $patch$
DECLARE d text; needle text;
BEGIN
 d:=pg_get_functiondef('registration_review_gate.requirement(uuid,uuid)'::regprocedure);
 needle:=$needle$AND member_id=p_member_id AND exempt) THEN v_state:='exempt';$needle$;
 IF position(needle IN d)=0 THEN RAISE EXCEPTION 'SATISFACTION_GATE_BASELINE_CHANGED'; END IF;
 EXECUTE replace(d,needle,needle||$replace$
  ELSIF activity_satisfaction.review_exempt(p_round_id,p_member_id) THEN v_state:='not_played';$replace$);
 d:=pg_get_functiondef('public.player_list_round_peer_review_events()'::regprocedure);
 needle:=$needle$'has_submitted_feedback',EXISTS($needle$;
 IF position(needle IN d)=0 THEN RAISE EXCEPTION 'SATISFACTION_EVENTS_BASELINE_CHANGED'; END IF;
 EXECUTE replace(d,needle,$replace$'not_played',activity_satisfaction.declared_not_played(r.id,v_player),$replace$||needle);
END;
$patch$;

CREATE FUNCTION activity_satisfaction.scrub_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
BEGIN
 IF NEW.anonymized_at IS NULL OR OLD.anonymized_at IS NOT NULL THEN RETURN NEW; END IF;
 UPDATE private.round_satisfaction_audit SET reason=NULL,before_values='{}'::jsonb,after_values='{}'::jsonb
 WHERE member_id=NEW.id OR after_values->'named_member_ids' ? NEW.id::text OR before_values->'named_member_ids' ? NEW.id::text;
 UPDATE private.round_satisfaction SET note='',decision_reason=NULL,updated_at=clock_timestamp() WHERE member_id=NEW.id;
 UPDATE private.round_satisfaction SET named_member_ids=array_remove(named_member_ids,NEW.id),updated_at=clock_timestamp()
 WHERE NEW.id=ANY(named_member_ids);
 RETURN NEW;
END;
$function$;
CREATE TRIGGER activity_satisfaction_scrub_member AFTER UPDATE OF anonymized_at ON public.members
FOR EACH ROW EXECUTE FUNCTION activity_satisfaction.scrub_member();

REVOKE ALL ON FUNCTION activity_satisfaction.kind(uuid),activity_satisfaction.enabled(uuid),activity_satisfaction.can_submit(uuid,uuid),
 activity_satisfaction.group_ids(uuid,uuid),activity_satisfaction.declared_not_played(uuid,uuid),activity_satisfaction.review_exempt(uuid,uuid),
 activity_satisfaction.tag_allowed(text,text[]),activity_satisfaction.record_json(private.round_satisfaction),
 activity_satisfaction.player_state(uuid,uuid),activity_satisfaction.player_get(uuid),
 activity_satisfaction.lock_for_write(uuid,uuid,integer),activity_satisfaction.save_rating(uuid,integer,text[],text,integer),
 activity_satisfaction.declare_not_played(uuid,text,text,uuid[],integer),activity_satisfaction.admin_get(uuid),
 activity_satisfaction.admin_decide(uuid,uuid,text,integer,text),activity_satisfaction.scrub_member()
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION activity_satisfaction.player_get(uuid),activity_satisfaction.save_rating(uuid,integer,text[],text,integer),
 activity_satisfaction.declare_not_played(uuid,text,text,uuid[],integer),activity_satisfaction.admin_get(uuid),
 activity_satisfaction.admin_decide(uuid,uuid,text,integer,text) TO authenticated;
REVOKE ALL ON FUNCTION public.player_get_activity_satisfaction(uuid),public.player_save_activity_satisfaction(uuid,integer,text[],text,integer),
 public.player_declare_activity_not_played(uuid,text,text,uuid[],integer),public.admin_get_activity_satisfaction(uuid),
 public.admin_decide_activity_not_played(uuid,uuid,text,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.player_get_activity_satisfaction(uuid),public.player_save_activity_satisfaction(uuid,integer,text[],text,integer),
 public.player_declare_activity_not_played(uuid,text,text,uuid[],integer),public.admin_get_activity_satisfaction(uuid),
 public.admin_decide_activity_not_played(uuid,uuid,text,integer,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
