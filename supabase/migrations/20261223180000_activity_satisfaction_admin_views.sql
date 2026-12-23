-- Cross-activity admin views for activity satisfaction: a queue of not-played
-- declarations that need staff confirmation, its pending count, and one
-- overview row per activity. Read-only additions; no player data, rule, score
-- or requirement changes. A declaration whose member has already reviewed a
-- partner is reported as "reviewed" instead of "pending", because nothing
-- blocks that member any more.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='2min';

DO $dependencies$
BEGIN
 IF to_regprocedure('activity_satisfaction.admin_get(uuid)') IS NULL
   OR to_regprocedure('activity_satisfaction.review_exempt(uuid,uuid)') IS NULL
   OR to_regprocedure('registration_review_gate.completed(uuid,uuid)') IS NULL
   OR to_regprocedure('registration_review_gate.ended_at(uuid)') IS NULL THEN
   RAISE EXCEPTION 'SATISFACTION_ADMIN_VIEWS_DEPENDENCIES_MISSING';
 END IF;
END;
$dependencies$;

CREATE FUNCTION activity_satisfaction.not_played_status(p_row private.round_satisfaction)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT COALESCE(p_row.decision,CASE
   WHEN activity_satisfaction.review_exempt(p_row.round_id,p_row.member_id) THEN 'auto_exempt'
   WHEN registration_review_gate.completed(p_row.round_id,p_row.member_id) THEN 'reviewed'
   ELSE 'pending' END)
$function$;
-- Test accounts count only inside test activities, so a rehearsal is visible
-- to staff while formal activities never include test members.
CREATE FUNCTION activity_satisfaction.counted(p_round_id uuid,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT EXISTS(SELECT 1 FROM public.members m JOIN public.match_rounds r ON r.id=p_round_id
   WHERE m.id=p_member_id AND m.anonymized_at IS NULL AND r.deleted_at IS NULL AND (NOT m.is_test OR r.is_test))
$function$;
CREATE FUNCTION activity_satisfaction.not_played_json(p_row private.round_satisfaction)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT jsonb_build_object('round_id',p_row.round_id,'round_name',r.round_name,'is_test',r.is_test,'member_id',p_row.member_id,
   'full_name',COALESCE(NULLIF(btrim(i.full_name),''),'未填写姓名'),'nickname',NULLIF(btrim(i.nickname),''),
   'reason',p_row.reason,'note',p_row.note,'result_id',p_row.result_id,
   'named',COALESCE((SELECT jsonb_agg(COALESCE(NULLIF(btrim(n.full_name),''),'未填写姓名') ORDER BY named.id)
     FROM unnest(p_row.named_member_ids) AS named(id) LEFT JOIN public.member_identity n ON n.member_id=named.id),'[]'::jsonb),
   'group',COALESCE((SELECT jsonb_agg(jsonb_build_object('full_name',COALESCE(NULLIF(btrim(g.full_name),''),'未填写姓名'),
       'declared',EXISTS(SELECT 1 FROM private.round_satisfaction o WHERE o.round_id=p_row.round_id AND o.member_id=other.id
         AND o.outcome='not_played' AND o.result_id=p_row.result_id)) ORDER BY other.id)
     FROM unnest(activity_satisfaction.group_ids(p_row.round_id,p_row.member_id)) AS other(id)
     LEFT JOIN public.member_identity g ON g.member_id=other.id),'[]'::jsonb),
   'status',activity_satisfaction.not_played_status(p_row),
   'decision_reason',p_row.decision_reason,'decided_by_name',p_row.decided_by_name,'decided_at',p_row.decided_at,
   'version',p_row.version,'updated_at',p_row.updated_at)
 FROM public.match_rounds r LEFT JOIN public.member_identity i ON i.member_id=p_row.member_id WHERE r.id=p_row.round_id
$function$;

-- The per-activity reader now shares the row shape, status and test-account
-- rule with the queue. Everything else it returns is unchanged.
CREATE OR REPLACE FUNCTION activity_satisfaction.admin_get(p_round_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_super boolean; v_ratings jsonb; v_not_played jsonb; v_summary jsonb; v_tags jsonb;
BEGIN
 PERFORM private.peer_current_admin();
 IF NOT activity_satisfaction.enabled(p_round_id) THEN RETURN jsonb_build_object('enabled',false); END IF;
 v_super:=private.member_master_is_super_admin();
 WITH rated AS MATERIALIZED (SELECT s.* FROM private.round_satisfaction s
   WHERE s.round_id=p_round_id AND s.outcome='rated' AND activity_satisfaction.counted(s.round_id,s.member_id))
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
   FROM private.round_satisfaction s CROSS JOIN LATERAL unnest(s.tags) AS tag
   WHERE s.round_id=p_round_id AND s.outcome='rated' AND activity_satisfaction.counted(s.round_id,s.member_id) GROUP BY tag) t;
 SELECT COALESCE(jsonb_agg(activity_satisfaction.not_played_json(s) ORDER BY s.result_id,s.updated_at,s.member_id),'[]'::jsonb)
 INTO v_not_played FROM private.round_satisfaction s
 WHERE s.round_id=p_round_id AND s.outcome='not_played' AND activity_satisfaction.counted(s.round_id,s.member_id);
 RETURN v_summary||jsonb_build_object('enabled',true,'kind',activity_satisfaction.kind(p_round_id),'can_view_names',v_super,
   'participant_count',(SELECT count(*) FROM private.round_peer_review_participants p
     WHERE p.round_id=p_round_id AND private.peer_participant_eligible(p_round_id,p.member_id)),
   'tags',v_tags,'ratings',v_ratings,'not_played',v_not_played);
END;
$function$;

CREATE FUNCTION activity_satisfaction.admin_pending_count()
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
BEGIN
 PERFORM private.peer_current_admin();
 RETURN (SELECT count(*)::integer FROM private.round_satisfaction s
   WHERE s.outcome='not_played' AND s.decision IS NULL AND activity_satisfaction.counted(s.round_id,s.member_id)
     AND activity_satisfaction.not_played_status(s)='pending');
END;
$function$;
CREATE FUNCTION public.admin_count_pending_activity_not_played()
RETURNS integer LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT activity_satisfaction.admin_pending_count()
$function$;

CREATE FUNCTION activity_satisfaction.admin_list_not_played(p_status text,p_page integer,p_page_size integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_total bigint; v_rows jsonb;
BEGIN
 PERFORM private.peer_current_admin();
 IF p_status IS NULL OR p_status NOT IN('pending','all') THEN RAISE EXCEPTION 'PEER_SATISFACTION_INVALID' USING ERRCODE='22023'; END IF;
 IF p_page IS NULL OR p_page<1 OR p_page>1000000 OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 100 THEN
   RAISE EXCEPTION 'PEER_PAGINATION_INVALID' USING ERRCODE='22023'; END IF;
 WITH filtered AS MATERIALIZED (
   SELECT s.*,activity_satisfaction.not_played_status(s) AS current_status FROM private.round_satisfaction s
   WHERE s.outcome='not_played' AND activity_satisfaction.counted(s.round_id,s.member_id)
 ), wanted AS (SELECT * FROM filtered WHERE p_status='all' OR current_status='pending'),
 page_rows AS (SELECT * FROM wanted ORDER BY (current_status='pending') DESC,updated_at,round_id,member_id
   LIMIT p_page_size OFFSET (p_page::bigint-1)*p_page_size)
 SELECT (SELECT count(*) FROM wanted),COALESCE((SELECT jsonb_agg(activity_satisfaction.not_played_json(
     (SELECT s FROM private.round_satisfaction s WHERE s.round_id=p.round_id AND s.member_id=p.member_id))
     ORDER BY (p.current_status='pending') DESC,p.updated_at,p.round_id,p.member_id) FROM page_rows p),'[]'::jsonb)
 INTO v_total,v_rows;
 RETURN jsonb_build_object('rows',v_rows,'total',v_total,'page',p_page,'page_size',p_page_size,
   'pending_count',activity_satisfaction.admin_pending_count());
END;
$function$;
CREATE FUNCTION public.admin_list_activity_not_played(p_status text DEFAULT 'pending',p_page integer DEFAULT 1,p_page_size integer DEFAULT 30)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT activity_satisfaction.admin_list_not_played(p_status,p_page,p_page_size)
$function$;

-- One row per activity that collects ratings. Totals only: no member is named.
CREATE FUNCTION activity_satisfaction.admin_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
BEGIN
 PERFORM private.peer_current_admin();
 RETURN jsonb_build_object('activities',COALESCE((SELECT jsonb_agg(jsonb_build_object(
     'round_id',r.id,'round_name',r.round_name,'kind',activity_satisfaction.kind(r.id),'is_test',r.is_test,
     'ended_at',registration_review_gate.ended_at(r.id),'closes_at',setting.closes_at,
     'participant_count',(SELECT count(*) FROM private.round_peer_review_participants p
       WHERE p.round_id=r.id AND private.peer_participant_eligible(r.id,p.member_id)),
     'rated_count',stat.rated,'average',stat.average,'low_count',stat.low,
     'not_played_count',stat.not_played,'pending_count',stat.pending)
     ORDER BY registration_review_gate.ended_at(r.id) DESC NULLS FIRST,r.id)
   FROM public.match_rounds r JOIN private.round_review_versions v ON v.round_id=r.id AND v.satisfaction_enabled
   LEFT JOIN private.round_peer_review_settings setting ON setting.round_id=r.id
   CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE s.outcome='rated') rated,
       round(avg(s.stars) FILTER(WHERE s.outcome='rated'),2) average,
       count(*) FILTER(WHERE s.outcome='rated' AND s.stars<=2) low,
       count(*) FILTER(WHERE s.outcome='not_played') not_played,
       count(*) FILTER(WHERE s.outcome='not_played' AND activity_satisfaction.not_played_status(s)='pending') pending
     FROM private.round_satisfaction s WHERE s.round_id=r.id AND activity_satisfaction.counted(s.round_id,s.member_id)) stat
   WHERE r.deleted_at IS NULL AND activity_satisfaction.enabled(r.id)),'[]'::jsonb));
END;
$function$;
CREATE FUNCTION public.admin_list_activity_satisfaction_overview()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT activity_satisfaction.admin_overview()
$function$;

REVOKE ALL ON FUNCTION activity_satisfaction.not_played_status(private.round_satisfaction),activity_satisfaction.counted(uuid,uuid),
 activity_satisfaction.not_played_json(private.round_satisfaction),activity_satisfaction.admin_pending_count(),
 activity_satisfaction.admin_list_not_played(text,integer,integer),activity_satisfaction.admin_overview()
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION activity_satisfaction.admin_pending_count(),activity_satisfaction.admin_list_not_played(text,integer,integer),
 activity_satisfaction.admin_overview() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_count_pending_activity_not_played(),public.admin_list_activity_not_played(text,integer,integer),
 public.admin_list_activity_satisfaction_overview() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_count_pending_activity_not_played(),public.admin_list_activity_not_played(text,integer,integer),
 public.admin_list_activity_satisfaction_overview() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
