BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Keep a single RPC signature for PostgREST. The trailing default also serves
-- callers that still pass the original six parameters or use their defaults.
DROP FUNCTION public.admin_list_member_peer_scores(text, integer, integer, text, text, text);
DROP FUNCTION unified_peer_review.list_member_scores(text, integer, integer, text, text, text);

CREATE FUNCTION unified_peer_review.list_member_scores(
  p_search text DEFAULT '', p_page integer DEFAULT 1, p_page_size integer DEFAULT 30,
  p_sort text DEFAULT 'latest_review_at', p_direction text DEFAULT 'desc',
  p_sample_status text DEFAULT 'all', p_review_window text DEFAULT 'all'
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  v_search text := lower(btrim(COALESCE(p_search, '')));
  v_after timestamptz;
  v_result jsonb;
BEGIN
  PERFORM private.peer_current_admin();
  IF private.member_master_is_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'PEER_SUPER_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000
     OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'PEER_DIRECTORY_PAGINATION_INVALID' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_search) > 100 OR p_sort IS NULL
     OR p_sort NOT IN ('score', 'reviewer_count', 'activity_count', 'review_count', 'sample_status', 'latest_review_at')
     OR p_direction IS NULL OR p_direction NOT IN ('asc', 'desc')
     OR p_sample_status IS NULL OR p_sample_status NOT IN ('all', 'ready', 'accumulating', 'unrated')
     OR p_review_window IS NULL OR p_review_window NOT IN ('all', '7d', '30d') THEN
    RAISE EXCEPTION 'PEER_DIRECTORY_FILTER_INVALID' USING ERRCODE = '22023';
  END IF;
  v_after := CASE p_review_window
    WHEN '7d' THEN now() - interval '168 hours'
    WHEN '30d' THEN now() - interval '720 hours'
  END;

  WITH members AS MATERIALIZED (
    SELECT m.id AS member_id, m.member_number,
      COALESCE(NULLIF(btrim(i.full_name), ''), '未填写姓名') AS full_name, NULLIF(btrim(i.nickname), '') AS nickname
    FROM public.members m LEFT JOIN public.member_identity i ON i.member_id = m.id
    WHERE m.status = 'approved' AND m.account_status = 'active' AND m.membership_type = 'player'
      AND m.record_scope = 'current' AND m.anonymized_at IS NULL AND NOT m.is_test
      AND (v_search = '' OR strpos(lower(COALESCE(i.full_name, '')), v_search) > 0
        OR strpos(lower(COALESCE(i.nickname, '')), v_search) > 0
        OR strpos(lower(COALESCE(m.member_number, '')), v_search) > 0)
  ), summary AS (
    SELECT * FROM unified_peer_review.score_summary(ARRAY(SELECT member_id FROM members))
  ), scored AS (
    SELECT m.*, s.score, COALESCE(s.reviewer_count, 0) AS reviewer_count,
      COALESCE(s.activity_count, 0) AS activity_count, COALESCE(s.review_count, 0) AS review_count, s.latest_review_at,
      CASE WHEN s.score IS NULL THEN 'unrated' WHEN s.eligible_for_publication THEN 'ready' ELSE 'accumulating' END AS sample_status
    FROM members m LEFT JOIN summary s USING (member_id)
  ), filtered AS MATERIALIZED (
    SELECT * FROM scored
    WHERE (p_sample_status = 'all' OR sample_status = p_sample_status)
      AND (v_after IS NULL OR latest_review_at BETWEEN v_after AND now())
  ), ranked AS (
    SELECT f.*, CASE p_sort
      WHEN 'score' THEN score
      WHEN 'reviewer_count' THEN reviewer_count
      WHEN 'activity_count' THEN activity_count
      WHEN 'review_count' THEN review_count
      WHEN 'sample_status' THEN CASE sample_status WHEN 'ready' THEN 2 WHEN 'accumulating' THEN 1 ELSE 0 END
    END AS sort_value
    FROM filtered f
  ), ordered AS (
    SELECT r.*, row_number() OVER (ORDER BY
      (p_sort <> 'sample_status' AND score IS NULL),
      CASE WHEN p_direction = 'asc' THEN sort_value END ASC,
      CASE WHEN p_direction = 'desc' THEN sort_value END DESC,
      CASE WHEN p_sort = 'latest_review_at' AND p_direction = 'asc' THEN latest_review_at END ASC NULLS LAST,
      CASE WHEN p_sort = 'latest_review_at' AND p_direction = 'desc' THEN latest_review_at END DESC NULLS LAST,
      full_name, member_id) AS ordinal
    FROM ranked r
  ), page_rows AS (
    SELECT * FROM ordered ORDER BY ordinal LIMIT p_page_size OFFSET (p_page::bigint - 1) * p_page_size
  )
  SELECT jsonb_build_object(
    'members', COALESCE((SELECT jsonb_agg(to_jsonb(p) - 'ordinal' - 'sort_value' ORDER BY ordinal) FROM page_rows p), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered), 'page', p_page, 'page_size', p_page_size,
    'sort', p_sort, 'direction', p_direction, 'sample_status', p_sample_status, 'can_view_member_number', true
  ) INTO v_result;
  RETURN v_result;
END;
$function$;

CREATE FUNCTION public.admin_list_member_peer_scores(
  p_search text DEFAULT '', p_page integer DEFAULT 1, p_page_size integer DEFAULT 30,
  p_sort text DEFAULT 'latest_review_at', p_direction text DEFAULT 'desc',
  p_sample_status text DEFAULT 'all', p_review_window text DEFAULT 'all'
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $function$
  SELECT unified_peer_review.list_member_scores(p_search, p_page, p_page_size, p_sort, p_direction, p_sample_status, p_review_window)
$function$;

REVOKE ALL ON FUNCTION unified_peer_review.list_member_scores(text, integer, integer, text, text, text, text),
  public.admin_list_member_peer_scores(text, integer, integer, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION unified_peer_review.list_member_scores(text, integer, integer, text, text, text, text),
  public.admin_list_member_peer_scores(text, integer, integer, text, text, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
