-- Admin-only reporting. The published score, its eligibility threshold and
-- every player-facing activity count still come from score_summary.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- One row per member and associated activity, even if there is both a signup
-- and a manual roster entry. No change to the source tables or any player RPC.
CREATE FUNCTION unified_peer_review.participation_rows(p_member_ids uuid[])
RETURNS TABLE(member_id uuid, round_id uuid, participation_status text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
  WITH candidates AS (
    SELECT s.member_id,s.round_id FROM public.match_round_submissions s WHERE s.member_id=ANY(p_member_ids)
    UNION
    SELECT p.member_id,p.round_id FROM private.round_peer_review_participants p WHERE p.member_id=ANY(p_member_ids)
  ), rounds AS MATERIALIZED (
    SELECT r.id,r.purpose,r.status,COALESCE(registration_review_gate.ended_at(r.id),
      (r.activity_end+1)::timestamp AT TIME ZONE 'Asia/Tokyo') AS ends_at
    FROM public.match_rounds r
    WHERE r.deleted_at IS NULL AND NOT r.is_test AND r.purpose IN ('registration','matching')
      AND r.id IN (SELECT c.round_id FROM candidates c)
  ), matched AS (
    -- Verify the same publication, outcome and group as current_match, in bulk.
    -- Admin reporting also covers members without a linked player login.
    SELECT a.member_id,a.round_id,a.result_id,
      matching_publication.member_ids(mr.member_a_id,mr.member_b_id,mr.group_members) AS group_ids
    FROM matching_publication.active_assignments a
    JOIN matching_publication.publications pub ON pub.id=a.publication_id
      AND pub.round_id=a.round_id AND pub.withdrawn_at IS NULL
    JOIN public.match_sessions ms ON ms.id=pub.session_id AND ms.round_id=a.round_id
      AND ms.status='confirmed' AND ms.publication_version=pub.version AND ms.publication_version>0
    JOIN public.match_results mr ON mr.id=a.result_id AND mr.session_id=ms.id
      AND mr.status='confirmed' AND mr.publication_version=ms.publication_version
    JOIN matching_publication.roster roster ON roster.publication_id=pub.id
      AND roster.member_id=a.member_id AND roster.result_id=mr.id AND roster.outcome='matched'
    WHERE a.member_id=ANY(p_member_ids)
      AND a.member_id=ANY(matching_publication.member_ids(mr.member_a_id,mr.member_b_id,mr.group_members))
  )
  SELECT c.member_id,c.round_id,
    CASE
      WHEN r.status='draft' THEN 'draft'
      WHEN s.cancelled_at IS NOT NULL THEN 'cancelled'
      WHEN p.included IS FALSE THEN 'excluded'
      WHEN r.ends_at IS NULL OR r.ends_at>now() THEN 'not_ended'
      WHEN s.member_id IS NULL AND p.source IS DISTINCT FROM 'manual' THEN 'not_registered'
      WHEN r.purpose='matching' AND a.result_id IS NULL AND p.source IS DISTINCT FROM 'manual' THEN 'unmatched'
      -- A decision about a withdrawn group cannot rule out a later group.
      WHEN r.purpose='matching' AND f.outcome='not_played' AND f.result_id=a.result_id
        -- Mirror review_exempt against the published group without requiring
        -- the member to still have a linked login. Pending alone never suffices.
        AND f.decision IS DISTINCT FROM 'rejected'
        AND (f.decision='exempt' OR (cardinality(a.group_ids)>1 AND NOT EXISTS (
          SELECT 1 FROM unnest(a.group_ids) peer(id)
          WHERE NOT EXISTS (
            SELECT 1 FROM private.round_satisfaction other
            WHERE other.round_id=c.round_id AND other.member_id=peer.id
              AND other.outcome='not_played' AND other.result_id=a.result_id
          )
        ))) THEN 'not_played'
      ELSE 'participated'
    END
  FROM candidates c
  JOIN rounds r ON r.id=c.round_id
  JOIN public.members m ON m.id=c.member_id AND NOT m.is_test AND m.anonymized_at IS NULL
  LEFT JOIN public.match_round_submissions s ON s.round_id=c.round_id AND s.member_id=c.member_id
  LEFT JOIN private.round_peer_review_participants p ON p.round_id=c.round_id AND p.member_id=c.member_id
  LEFT JOIN matched a ON a.round_id=c.round_id AND a.member_id=c.member_id
  LEFT JOIN private.round_satisfaction f ON f.round_id=c.round_id AND f.member_id=c.member_id
$function$;
REVOKE ALL ON FUNCTION unified_peer_review.participation_rows(uuid[]) FROM PUBLIC,anon,authenticated,service_role;

-- Patch only the two existing admin readers. Keep their signatures, access
-- checks, grants and all unrelated fields. Fail atomically on a baseline change.
DO $migration$
DECLARE
  v_list regprocedure := 'unified_peer_review.list_member_scores(text,integer,integer,text,text,text,text,text)'::regprocedure;
  v_detail regprocedure := 'unified_peer_review.member_score_detail(uuid,text,integer,integer,uuid)'::regprocedure;
  v_target regprocedure;
  v_def text;
  edit text[];
BEGIN
  FOREACH v_target IN ARRAY ARRAY[v_list,v_detail] LOOP
    v_def := pg_get_functiondef(v_target);
    IF strpos(v_def,'PEER_SUPER_ADMIN_REQUIRED')=0 OR strpos(v_def,'private.peer_current_admin()')=0 THEN
      RAISE EXCEPTION 'Missing admin guard on %',v_target;
    END IF;
    FOREACH edit SLICE 1 IN ARRAY ARRAY[
      ['list',$q$'activity_count', 'review_count'$q$,$q$'activity_count', 'participation_count', 'review_count'$q$],
      ['list',$q$), scored AS MATERIALIZED ($q$,$q$), participation AS (
    SELECT member_id,count(*) AS participation_count
    FROM unified_peer_review.participation_rows(ARRAY(SELECT member_id FROM members))
    WHERE participation_status='participated' GROUP BY member_id
  ), scored AS MATERIALIZED ($q$],
      ['list','SELECT m.*, private.resolve_peer_publication',
        'SELECT m.*, COALESCE(p.participation_count,0) AS participation_count, private.resolve_peer_publication'],
      ['list','FROM members m LEFT JOIN summary s USING (member_id)',
        'FROM members m LEFT JOIN summary s USING (member_id) LEFT JOIN participation p USING (member_id)'],
      ['list',$q$WHEN 'activity_count' THEN activity_count$q$,$q$WHEN 'activity_count' THEN activity_count
      WHEN 'participation_count' THEN participation_count$q$],
      ['list',$q$p_sort <> 'sample_status' AND score IS NULL$q$,
        $q$p_sort NOT IN ('sample_status','activity_count','participation_count') AND score IS NULL$q$],
      ['detail',$q$'in_review_roster',roster.member_id$q$,$q$'participation_status',COALESCE(part.participation_status,'not_registered'),
   'in_review_roster',roster.member_id$q$],
      ['detail','LEFT JOIN activities a ON a.round_id=r.id',
        $q$LEFT JOIN activities a ON a.round_id=r.id
 LEFT JOIN unified_peer_review.participation_rows(ARRAY[p_member_id]) part ON part.round_id=r.id$q$],
      ['detail',$q$'summary',v_summary,'operational_score'$q$,$q$'summary',v_summary || jsonb_build_object(
     'participation_count',(SELECT count(*) FROM jsonb_array_elements(v_activities) row_data
       WHERE row_data->>'participation_status'='participated')),'operational_score'$q$]
    ] LOOP
      CONTINUE WHEN (edit[1]='list') IS DISTINCT FROM (v_target=v_list);
      IF length(v_def)-length(replace(v_def,edit[2],'')) <> length(edit[2]) THEN
        RAISE EXCEPTION 'Unexpected peer score reader definition for %, anchor %',v_target,edit[2];
      END IF;
      v_def:=replace(v_def,edit[2],edit[3]);
    END LOOP;
    EXECUTE v_def;
  END LOOP;
END;
$migration$;
NOTIFY pgrst,'reload schema';
COMMIT;
