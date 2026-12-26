BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Separate from historical profile metrics (including default 5 and old manual values).
CREATE TABLE private.peer_publication_runs (
  day date PRIMARY KEY,
  ran_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE private.peer_publications (
  member_id uuid PRIMARY KEY REFERENCES public.members(id) ON DELETE CASCADE,
  auto_score numeric(2,1) CHECK (auto_score BETWEEN 1 AND 5),
  published_at timestamptz,
  mode text NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto','manual','paused')),
  manual_score numeric(2,1) CHECK (manual_score BETWEEN 1 AND 5),
  version integer NOT NULL DEFAULT 1,
  CHECK ((mode = 'manual') = (manual_score IS NOT NULL)),
  CHECK ((auto_score IS NULL) = (published_at IS NULL))
);
CREATE TABLE private.peer_publication_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL,
  note text NOT NULL,
  before_mode text NOT NULL,
  after_mode text NOT NULL,
  before_score numeric(2,1),
  after_score numeric(2,1)
);
CREATE INDEX peer_publication_history_member_idx ON private.peer_publication_history(member_id,id DESC);
ALTER TABLE private.peer_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.peer_publication_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.peer_publication_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.peer_publications, private.peer_publication_runs, private.peer_publication_history
  FROM PUBLIC, anon, authenticated, service_role;

-- Atomic daily snapshot. A failed run rolls back its claim. Do not overwrite
-- manual choices; keep the automatic score fresh even when publication is paused.
CREATE FUNCTION public.refresh_peer_publications() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_day date := ((now() AT TIME ZONE 'Asia/Tokyo') - interval '3 hours')::date;
  v_count integer;
BEGIN
  INSERT INTO private.peer_publication_runs(day) VALUES (v_day) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  WITH scores AS MATERIALIZED (
    SELECT s.member_id,s.score FROM unified_peer_review.score_summary() s
    JOIN public.members m ON m.id=s.member_id
    WHERE s.eligible_for_publication AND m.status='approved' AND m.account_status='active'
      AND m.membership_type='player' AND m.record_scope='current' AND m.anonymized_at IS NULL AND NOT m.is_test
  ), targets AS (
    SELECT member_id FROM scores UNION SELECT member_id FROM private.peer_publications WHERE auto_score IS NOT NULL
  )
  INSERT INTO private.peer_publications AS p(member_id,auto_score,published_at)
    SELECT t.member_id,s.score,CASE WHEN s.score IS NOT NULL THEN now() END
    FROM targets t LEFT JOIN scores s USING (member_id) ORDER BY t.member_id
  ON CONFLICT (member_id) DO UPDATE SET auto_score=excluded.auto_score,
    published_at=excluded.published_at,version=p.version+1;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_peer_publications() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.refresh_peer_publications() TO service_role;

-- Shared decision for directory, admin detail and player reads. Recheck eligibility
-- before returning a published value, even if it was manually adjusted.
CREATE FUNCTION private.resolve_peer_publication(p_member_id uuid,p_activity_count bigint,p_ready boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH decision AS (
    SELECT p.*,
      CASE WHEN p_ready AND p.auto_score IS NOT NULL AND p.mode <> 'paused'
           THEN COALESCE(p.manual_score,p.auto_score) END AS visible
    FROM (SELECT 1) seed
    LEFT JOIN private.peer_publications p ON p.member_id=p_member_id
  )
  SELECT jsonb_build_object('member_id',p_member_id,'mode',COALESCE(mode,'auto'),
    'state',CASE WHEN visible IS NOT NULL THEN 'published'
                 WHEN p_activity_count>0 THEN 'accumulating' ELSE 'locked' END,
    'score',visible,'manual_score',manual_score,'auto_score',CASE WHEN p_ready THEN auto_score END,
    'published_at',published_at,'version',COALESCE(version,0),'activity_count',COALESCE(p_activity_count,0))
  FROM decision
$$;

CREATE FUNCTION private.peer_publication(p_member_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT private.resolve_peer_publication(p_member_id,s.activity_count,s.eligible_for_publication)
  FROM (SELECT 1) seed LEFT JOIN unified_peer_review.score_summary(ARRAY[p_member_id]) s ON true
$$;
REVOKE ALL ON FUNCTION private.resolve_peer_publication(uuid,bigint,boolean),private.peer_publication(uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Same universe and distinct round keys as score_summary. Never expose
-- individual ratings, comments or the identities of reviewers.
CREATE FUNCTION unified_peer_review.my_peer_activities() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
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
      FROM public.match_rounds r
      JOIN (SELECT DISTINCT round_id FROM unified_peer_review.score_review_rows(ARRAY[v_member],'valid')) rated
        ON rated.round_id=r.id
      ORDER BY r.activity_start DESC,r.id LIMIT 50
    ) activity
  );
END;
$$;
CREATE FUNCTION public.get_my_peer_activities() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT unified_peer_review.my_peer_activities()
$$;
REVOKE ALL ON FUNCTION unified_peer_review.my_peer_activities(), public.get_my_peer_activities()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION unified_peer_review.my_peer_activities(), public.get_my_peer_activities()
  TO authenticated;

CREATE FUNCTION unified_peer_review.read_publications(p_member_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM private.peer_current_admin();
  IF private.member_master_is_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'PEER_SUPER_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF cardinality(p_member_ids) NOT BETWEEN 1 AND 100 OR p_member_ids IS NULL THEN
    RAISE EXCEPTION 'PEER_PUBLICATION_INVALID' USING ERRCODE='22023';
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(private.peer_publication(m.id) || jsonb_build_object(
    'history',CASE WHEN cardinality(p_member_ids)=1 THEN COALESCE((
      SELECT jsonb_agg(to_jsonb(h) - 'id' - 'member_id' - 'actor_id' ORDER BY h.id DESC)
      FROM private.peer_publication_history h WHERE h.member_id=m.id
    ),'[]'::jsonb) ELSE '[]'::jsonb END)), '[]'::jsonb)
    FROM public.members m WHERE m.id=ANY(p_member_ids) AND m.status='approved'
      AND m.account_status='active' AND m.membership_type='player' AND m.record_scope='current'
      AND m.anonymized_at IS NULL AND NOT m.is_test);
END;
$$;
CREATE FUNCTION public.admin_peer_publications(p_member_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT unified_peer_review.read_publications(p_member_ids)
$$;

CREATE FUNCTION unified_peer_review.set_publication(p_member_id uuid,p_mode text,p_score numeric,p_reason text,p_note text,p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_actor uuid;
  v_before jsonb;
  v_after jsonb;
BEGIN
  PERFORM private.peer_lock_admin();
  v_actor := private.peer_current_admin();
  IF private.member_master_is_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'PEER_SUPER_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('auto','manual','paused')
    OR (p_mode='manual') IS DISTINCT FROM (p_score IS NOT NULL)
    OR p_score NOT BETWEEN 1 AND 5 OR round(p_score,1)<>p_score
    OR char_length(btrim(COALESCE(p_reason,''))) NOT BETWEEN 4 AND 500
    OR char_length(p_note)>2000 OR p_version IS NULL OR p_version<0 THEN
    RAISE EXCEPTION 'PEER_PUBLICATION_INVALID' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.members m WHERE m.id=p_member_id AND m.status='approved'
    AND m.account_status='active' AND m.membership_type='player' AND m.record_scope='current'
    AND m.anonymized_at IS NULL AND NOT m.is_test FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PEER_PUBLICATION_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM private.peer_publications WHERE member_id=p_member_id FOR UPDATE;
  v_before := private.peer_publication(p_member_id);
  IF (v_before->>'version')::integer <> p_version THEN RAISE EXCEPTION 'PEER_PUBLICATION_CONFLICT'; END IF;
  IF (p_mode <> 'auto' AND v_before->>'auto_score' IS NULL) OR p_version=0 THEN
    RAISE EXCEPTION 'PEER_NOT_PUBLISHED';
  END IF;
  UPDATE private.peer_publications SET mode=p_mode,manual_score=p_score,version=version+1
    WHERE member_id=p_member_id AND version=p_version;
  IF NOT FOUND THEN RAISE EXCEPTION 'PEER_PUBLICATION_CONFLICT'; END IF;
  v_after := private.peer_publication(p_member_id);
  INSERT INTO private.peer_publication_history(member_id,actor_id,actor,reason,note,before_mode,after_mode,before_score,after_score)
    VALUES (p_member_id,v_actor,COALESCE(NULLIF(btrim((SELECT name FROM public.admin_users WHERE id=v_actor)),''),'超级管理员'),
            btrim(p_reason),btrim(COALESCE(p_note,'')),v_before->>'mode',p_mode,
            (v_before->>'score')::numeric,(v_after->>'score')::numeric);
END;
$$;
CREATE FUNCTION public.admin_set_peer_publication(p_member_id uuid,p_mode text,p_score numeric,p_reason text,p_note text,p_version integer)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT unified_peer_review.set_publication(p_member_id,p_mode,p_score,p_reason,p_note,p_version)
$$;
REVOKE ALL ON FUNCTION unified_peer_review.read_publications(uuid[]),public.admin_peer_publications(uuid[]),
  unified_peer_review.set_publication(uuid,text,numeric,text,text,integer),
  public.admin_set_peer_publication(uuid,text,numeric,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION unified_peer_review.read_publications(uuid[]),public.admin_peer_publications(uuid[]),
  unified_peer_review.set_publication(uuid,text,numeric,text,text,integer),
  public.admin_set_peer_publication(uuid,text,numeric,text,text,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_profile_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member_id uuid;
  v_result jsonb;
  v_readiness jsonb;
BEGIN
  v_member_id := private.profile_current_approved_member_id();
  IF v_member_id IS NULL THEN
    RAISE EXCEPTION 'Approved player access is required';
  END IF;

  v_readiness := private.member_matching_readiness(v_member_id);

  SELECT jsonb_build_object(
    'member_id', member.id,
    'member_number', member.member_number,
    'status', member.status,
    'email', member.email,
    'line_user_id', member.line_user_id,
    'full_name', identity.full_name,
    'gender', identity.gender,
    'nickname', identity.nickname,
    'school_name', identity.school_name,
    'department', identity.department,
    'personal_avatar_path', identity.personal_avatar_path,
    'level', COALESCE(metrics.member_level, 1),
    'compatibility_score', pub.value->'score',
    'compatibility_state', pub.value->>'state',
    'compatibility_status', CASE WHEN pub.value->>'state'='published' THEN 'published' ELSE 'pending' END,
    'activity_count', (pub.value->>'activity_count')::integer,
    'last_activity_at', stats.last_activity_at,
    'community_profile_id', community.id,
    'community_avatar_kind', community.avatar_kind,
    'community_avatar_path', CASE
      WHEN community.avatar_kind = 'personal' THEN identity.personal_avatar_path
      ELSE community.avatar_path
    END,
    'community_preset_avatar', community.preset_avatar,
    'identity_complete', (
      identity.id IS NOT NULL
      AND NULLIF(btrim(identity.full_name), '') IS NOT NULL
      AND identity.gender IN ('male', 'female', 'other')
    ),
    'supplementary_complete', (v_readiness->>'supplementary')::boolean,
    'personality_complete', (v_readiness->>'personality')::boolean,
    'quiz_complete', (v_readiness->>'quiz')::boolean
  )
  INTO v_result
  FROM public.members AS member
  LEFT JOIN public.member_identity AS identity
    ON identity.member_id = member.id
  LEFT JOIN private.member_profile_metrics AS metrics
    ON metrics.member_id = member.id
  LEFT JOIN public.member_dynamic_stats AS stats
    ON stats.member_id = member.id
  LEFT JOIN private.community_profile_members AS mapping
    ON mapping.member_id = member.id
  LEFT JOIN public.community_profiles AS community
    ON community.id = mapping.profile_id
  CROSS JOIN LATERAL (SELECT private.peer_publication(member.id) AS value OFFSET 0) pub
  WHERE member.id = v_member_id;

  RETURN v_result;
END;
$$;
CREATE OR REPLACE FUNCTION public.get_community_member_profile_metrics(
  p_profile_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF private.profile_current_approved_member_id() IS NULL
     OR NOT private.community_can_read() THEN
    RAISE EXCEPTION 'Approved community membership is required';
  END IF;
  -- School, level and participation count are explicitly approved-community
  -- profile fields. Both directions of the block relationship are respected.
  IF private.community_interaction_is_blocked(p_profile_id) THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'profile_id', profile.id,
    'school_name', identity.school_name,
    'level', COALESCE(metrics.member_level, 1),
    'compatibility_score', pub.value->'score',
    'compatibility_state', pub.value->>'state',
    'compatibility_status', CASE WHEN pub.value->>'state'='published' THEN 'published' ELSE 'pending' END,
    'activity_count', (pub.value->>'activity_count')::integer
  )
  INTO v_result
  FROM public.community_profiles AS profile
  JOIN private.community_profile_members AS mapping
    ON mapping.profile_id = profile.id
  JOIN public.member_identity AS identity
    ON identity.member_id = mapping.member_id
  LEFT JOIN private.member_profile_metrics AS metrics
    ON metrics.member_id = mapping.member_id
  JOIN public.members AS member
    ON member.id = mapping.member_id
  CROSS JOIN LATERAL (SELECT private.peer_publication(member.id) AS value OFFSET 0) pub
  WHERE profile.id = p_profile_id
    AND member.status = 'approved' AND member.account_status='active'
    AND member.record_scope='current' AND member.membership_type='player'
    AND member.anonymized_at IS NULL;

  RETURN v_result;
END;
$$;
DROP FUNCTION public.admin_list_member_peer_scores(text, integer, integer, text, text, text, text);
DROP FUNCTION unified_peer_review.list_member_scores(text, integer, integer, text, text, text, text);

CREATE FUNCTION unified_peer_review.list_member_scores(
  p_search text DEFAULT '', p_page integer DEFAULT 1, p_page_size integer DEFAULT 30,
  p_sort text DEFAULT 'latest_review_at', p_direction text DEFAULT 'desc',
  p_sample_status text DEFAULT 'all', p_review_window text DEFAULT 'all', p_publication text DEFAULT 'all'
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
     OR p_publication IS NULL OR p_publication NOT IN ('all','locked','accumulating','published','manual','paused')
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
  ), scored AS MATERIALIZED (
    SELECT m.*, private.resolve_peer_publication(m.member_id,s.activity_count,s.eligible_for_publication)
      - 'manual_score' - 'auto_score' - 'published_at' - 'version' - 'member_id' - 'activity_count' AS publication,
      s.score, COALESCE(s.reviewer_count, 0) AS reviewer_count,
      COALESCE(s.activity_count, 0) AS activity_count, COALESCE(s.review_count, 0) AS review_count, s.latest_review_at,
      CASE WHEN s.score IS NULL THEN 'unrated' WHEN s.eligible_for_publication THEN 'ready' ELSE 'accumulating' END AS sample_status
    FROM members m LEFT JOIN summary s USING (member_id)
  ), filtered AS MATERIALIZED (
    SELECT * FROM scored
    WHERE (p_sample_status = 'all' OR sample_status = p_sample_status)
      AND (p_publication = 'all' OR publication->>'state'=p_publication OR publication->>'mode'=p_publication)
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
    'sort', p_sort, 'direction', p_direction, 'sample_status', p_sample_status, 'publication', p_publication, 'can_view_member_number', true
  ) INTO v_result;
  RETURN v_result;
END;
$function$;

CREATE FUNCTION public.admin_list_member_peer_scores(
  p_search text DEFAULT '', p_page integer DEFAULT 1, p_page_size integer DEFAULT 30,
  p_sort text DEFAULT 'latest_review_at', p_direction text DEFAULT 'desc',
  p_sample_status text DEFAULT 'all', p_review_window text DEFAULT 'all', p_publication text DEFAULT 'all'
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $function$
  SELECT unified_peer_review.list_member_scores(p_search, p_page, p_page_size, p_sort, p_direction, p_sample_status, p_review_window, p_publication)
$function$;

REVOKE ALL ON FUNCTION unified_peer_review.list_member_scores(text, integer, integer, text, text, text, text, text),
  public.admin_list_member_peer_scores(text, integer, integer, text, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION unified_peer_review.list_member_scores(text, integer, integer, text, text, text, text, text),
  public.admin_list_member_peer_scores(text, integer, integer, text, text, text, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
