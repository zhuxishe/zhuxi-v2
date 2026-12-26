-- Player counters follow the admin participation column. Keep peer_publication,
-- its full rated sample, the two admin readers and the publication job intact.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- These internal rows are never callable by the player. Both the count and
-- the authenticated recent list use exactly the same unpaginated set.
CREATE FUNCTION unified_peer_review.participated_rounds(p_member_id uuid)
RETURNS TABLE(round_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $function$
  SELECT p.round_id
  FROM unified_peer_review.participation_rows(ARRAY[p_member_id]) p
  WHERE p.participation_status='participated'
$function$;
REVOKE ALL ON FUNCTION unified_peer_review.participated_rounds(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Retain the existing authorization, block checks, level and score fields in
-- both profile readers. Each query already resolves the target as member.id.
DO $migration$
DECLARE
  target regprocedure;
  definition text;
  original constant text := $old$'activity_count', (pub.value->>'activity_count')::integer$old$;
  replacement constant text := $new$'activity_count', (SELECT count(*)::integer FROM unified_peer_review.participated_rounds(member.id)),
    'activity_count_basis', 'participated'$new$;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.get_my_profile_summary()'::regprocedure,
    'public.get_community_member_profile_metrics(uuid)'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(target);
    IF strpos(definition,'private.profile_current_approved_member_id()')=0
       OR strpos(definition,'private.peer_publication(member.id)')=0
       OR (target='public.get_community_member_profile_metrics(uuid)'::regprocedure AND (
            strpos(definition,'private.community_can_read()')=0 OR
            strpos(definition,'private.community_interaction_is_blocked(p_profile_id)')=0))
       OR length(definition)-length(replace(definition,original,''))<>length(original)
       OR strpos(definition,'activity_count_basis')>0 THEN
      RAISE EXCEPTION 'Unexpected player profile definition for %',target;
    END IF;
    EXECUTE replace(definition,original,replacement);
  END LOOP;
END;
$migration$;

-- Do not repurpose get_my_peer_activities: it still returns rated rounds for
-- existing consumers. No caller-provided member ID or participation reasons.
CREATE FUNCTION unified_peer_review.my_participated_activities() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
DECLARE
  v_member uuid := private.profile_current_approved_member_id();
BEGIN
  IF v_member IS NULL THEN
    RAISE EXCEPTION 'Approved player access is required' USING ERRCODE='42501';
  END IF;
  RETURN (
    SELECT COALESCE(jsonb_agg(to_jsonb(activity) ORDER BY activity.activity_date DESC,activity.id),'[]'::jsonb)
    FROM (
      SELECT r.id,r.round_name AS title,r.activity_start AS activity_date
      FROM unified_peer_review.participated_rounds(v_member) p
      JOIN public.match_rounds r ON r.id=p.round_id
      ORDER BY r.activity_start DESC,r.id LIMIT 50
    ) activity
  );
END;
$function$;
CREATE FUNCTION public.get_my_participated_activities() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
  SELECT unified_peer_review.my_participated_activities()
$function$;
REVOKE ALL ON FUNCTION unified_peer_review.my_participated_activities(),public.get_my_participated_activities()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION unified_peer_review.my_participated_activities(),public.get_my_participated_activities()
  TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
