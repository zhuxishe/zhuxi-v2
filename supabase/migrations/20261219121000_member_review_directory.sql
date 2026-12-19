-- Additive, read-only. The previous directory RPC remains available during rollout.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE SCHEMA member_review;
REVOKE ALL ON SCHEMA member_review FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA member_review TO authenticated;

-- Single classification for counts and filters. A pending shell is not an application.
CREATE FUNCTION member_review.classify(
  p_status text, p_stage text, p_step integer, p_has_identity boolean, p_ignored boolean
) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_status <> 'pending' THEN p_status
    WHEN p_stage = 'not_started' THEN 'not_started'
    WHEN p_stage IN ('submitted','complete') AND p_step = 4 AND p_has_identity
      THEN CASE WHEN p_ignored THEN 'ignored' ELSE 'pending' END
    ELSE 'in_progress'
  END
$$;
REVOKE ALL ON FUNCTION member_review.classify(text,text,integer,boolean,boolean)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION member_review.directory(
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 50,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_account_status text DEFAULT NULL,
  p_profile_stage text DEFAULT NULL,
  p_record_source text DEFAULT NULL,
  p_schools text[] DEFAULT NULL,
  p_sort text DEFAULT 'default',
  p_school_order text DEFAULT 'default',
  p_summary boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_search text := NULLIF(btrim(p_search), '');
  v_can_read_high_risk boolean := private.member_master_is_super_admin();
  v_total bigint;
  v_items jsonb;
  v_schools jsonb;
  v_page integer;
BEGIN
  IF private.member_master_is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'MEMBER_MASTER_ADMIN_REQUIRED';
  END IF;
  IF p_summary THEN
    -- All dashboard numbers come from one statement and the active account scope.
    RETURN (
      WITH states AS MATERIALIZED (
        SELECT member_review.classify(m.status, m.profile_stage, m.onboarding_step,
          i.member_id IS NOT NULL, a.member_id IS NOT NULL) AS state
        FROM public.members m
        LEFT JOIN public.member_identity i ON i.member_id = m.id
        LEFT JOIN public.member_application_ignores a ON a.member_id = m.id
        WHERE m.record_scope = 'current' AND m.account_status = 'active' AND NOT m.is_test
      )
      SELECT jsonb_build_object(
        'total', count(*),
        'unsubmitted', count(*) FILTER (WHERE state IN ('not_started', 'in_progress')),
        'pending', count(*) FILTER (WHERE state = 'pending'),
        'ignored', count(*) FILTER (WHERE state = 'ignored'),
        'approved', count(*) FILTER (WHERE state = 'approved'),
        'rejected', count(*) FILTER (WHERE state = 'rejected'),
        'inactive', count(*) FILTER (WHERE state = 'inactive')
      ) FROM states
    );
  END IF;

  IF p_page IS NULL OR p_page < 1
     OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'MEMBER_MASTER_PAGINATION_INVALID';
  END IF;
  IF p_status IS NOT NULL
     AND p_status NOT IN ('not_started', 'in_progress', 'unsubmitted', 'pending', 'ignored', 'approved', 'rejected', 'inactive') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'MEMBER_MASTER_FILTER_INVALID';
  END IF;
  IF p_account_status IS NOT NULL
     AND p_account_status NOT IN ('active', 'suspended', 'closed') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'MEMBER_MASTER_FILTER_INVALID';
  END IF;
  IF p_profile_stage IS NOT NULL
     AND p_profile_stage NOT IN ('not_started', 'in_progress', 'submitted', 'complete') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'MEMBER_MASTER_FILTER_INVALID';
  END IF;
  IF p_record_source IS NOT NULL
     AND p_record_source NOT IN ('app', 'line', 'legacy', 'import', 'admin') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'MEMBER_MASTER_FILTER_INVALID';
  END IF;

  IF p_sort IS NULL OR p_sort NOT IN ('default', 'updated_asc', 'updated_desc', 'number_asc', 'number_desc')
     OR p_school_order IS NULL OR p_school_order NOT IN ('default', 'name_asc', 'name_desc', 'count_desc') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'MEMBER_MASTER_FILTER_INVALID';
  END IF;
  IF NOT v_can_read_high_risk AND p_sort IN ('number_asc', 'number_desc') THEN
    p_sort := 'default';
  END IF;

  WITH base AS MATERIALIZED (
    SELECT
      member.id AS member_id,
      COALESCE(NULLIF(btrim(identity.full_name), ''), legacy_rollup.full_name) AS full_name,
      identity.nickname,
      member.email,
      CASE WHEN v_can_read_high_risk THEN auth_user.email ELSE NULL END AS auth_email,
      CASE WHEN v_can_read_high_risk THEN
        CASE
          WHEN jsonb_typeof(auth_user.raw_app_meta_data->'providers') = 'array'
            THEN auth_user.raw_app_meta_data->'providers'
          WHEN NULLIF(auth_user.raw_app_meta_data->>'provider', '') IS NOT NULL
            THEN jsonb_build_array(auth_user.raw_app_meta_data->>'provider')
          ELSE '[]'::jsonb
        END
      ELSE '[]'::jsonb END AS auth_providers,
      private.member_directory_school_name(COALESCE(NULLIF(btrim(identity.school_name), ''), legacy_rollup.school)) AS school_name,
      member.status,
      review.state AS review_status,
      member.profile_stage,
      member.record_source,
      member.onboarding_step,
      member.last_profile_saved_at,
      member.submitted_at,
      member.created_at,
      member.updated_at,
      CASE WHEN v_can_read_high_risk THEN member.member_number ELSE NULL END AS member_number,
      member.account_status,
      member.user_id IS NOT NULL AS auth_bound,
      legacy_rollup.record_count > 0 AS has_legacy_record,
      legacy_rollup.record_count AS legacy_record_count
    FROM public.members AS member
    LEFT JOIN public.member_identity AS identity ON identity.member_id = member.id
    LEFT JOIN public.member_application_ignores AS ignored ON ignored.member_id = member.id
    CROSS JOIN LATERAL (SELECT member_review.classify(member.status, member.profile_stage,
      member.onboarding_step, identity.member_id IS NOT NULL, ignored.member_id IS NOT NULL) AS state) review
    LEFT JOIN auth.users AS auth_user ON auth_user.id = member.user_id
    LEFT JOIN LATERAL (
      SELECT
        count(*)::integer AS record_count,
        (
          array_agg(NULLIF(btrim(legacy.full_name), '') ORDER BY legacy.created_at, legacy.id)
          FILTER (WHERE NULLIF(btrim(legacy.full_name), '') IS NOT NULL)
        )[1] AS full_name,
        (
          array_agg(NULLIF(btrim(legacy.school), '') ORDER BY legacy.created_at, legacy.id)
          FILTER (WHERE NULLIF(btrim(legacy.school), '') IS NOT NULL)
        )[1] AS school
      FROM public.legacy_members AS legacy
      WHERE legacy.canonical_member_id = member.id
    ) AS legacy_rollup ON true
    WHERE member.record_scope = 'current' AND NOT member.is_test
      AND member.account_status <> 'unbound'
      AND (p_status IS NULL OR review.state = p_status
        OR (p_status = 'unsubmitted' AND review.state IN ('not_started', 'in_progress')))
      AND (p_account_status IS NULL OR member.account_status = p_account_status)
      AND (p_profile_stage IS NULL OR member.profile_stage = p_profile_stage)
      AND (p_record_source IS NULL OR member.record_source = p_record_source)
      AND (
        v_search IS NULL
        OR member.id::text ILIKE '%' || v_search || '%'
        OR COALESCE(identity.full_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(identity.nickname, '') ILIKE '%' || v_search || '%'
        OR COALESCE(member.email, '') ILIKE '%' || v_search || '%'
        OR EXISTS (
          SELECT 1
          FROM public.legacy_members AS legacy_search
          WHERE legacy_search.canonical_member_id = member.id
            AND (
              COALESCE(legacy_search.full_name, '') ILIKE '%' || v_search || '%'
              OR COALESCE(legacy_search.school, '') ILIKE '%' || v_search || '%'
              OR (
                v_can_read_high_risk
                AND COALESCE(legacy_search.member_no, '') ILIKE '%' || v_search || '%'
              )
            )
        )
        OR (
          v_can_read_high_risk
          AND (
            COALESCE(member.member_number, '') ILIKE '%' || v_search || '%'
            OR COALESCE(auth_user.email, '') ILIKE '%' || v_search || '%'
          )
        )
      )
  ), school_counts AS (
    SELECT COALESCE(school_name, '') AS value, count(*) AS count
    FROM base GROUP BY school_name
  ), filtered AS MATERIALIZED (
    SELECT base.*, school_counts.count AS school_count,
      substring(base.member_number FROM '[0-9]+$')::numeric AS number_value
    FROM base JOIN school_counts ON school_counts.value = COALESCE(base.school_name, '')
    WHERE COALESCE(cardinality(p_schools), 0) = 0
      OR COALESCE(base.school_name, '') IN (
        SELECT COALESCE(private.member_directory_school_name(school), '') FROM unnest(p_schools) AS school
      )
  ), ranked AS (
    SELECT filtered.*, row_number() OVER (ORDER BY
      CASE WHEN p_school_order <> 'default' THEN school_name IS NULL END ASC,
      CASE WHEN p_school_order = 'count_desc' THEN school_count END DESC,
      CASE WHEN p_school_order IN ('name_asc', 'count_desc') THEN school_name END COLLATE "C" ASC,
      CASE WHEN p_school_order = 'name_desc' THEN school_name END COLLATE "C" DESC,
      CASE WHEN p_sort = 'updated_asc' THEN updated_at END ASC NULLS LAST,
      CASE WHEN p_sort = 'updated_desc' THEN updated_at END DESC NULLS LAST,
      CASE WHEN p_sort IN ('number_asc', 'number_desc') THEN NULLIF(btrim(member_number), '') IS NULL END ASC,
      CASE WHEN p_sort = 'number_asc' THEN number_value END ASC NULLS LAST,
      CASE WHEN p_sort = 'number_desc' THEN number_value END DESC NULLS LAST,
      CASE WHEN p_sort = 'number_asc' THEN member_number END COLLATE "C" ASC NULLS LAST,
      CASE WHEN p_sort = 'number_desc' THEN member_number END COLLATE "C" DESC NULLS LAST,
      created_at DESC, member_id DESC
    ) AS directory_position
    FROM filtered
  ), pagination AS (
    SELECT count(*) AS total, least(p_page, greatest(1, ceil(count(*)::numeric / p_page_size)::integer)) AS page
    FROM filtered
  ), page_rows AS (
    SELECT * FROM ranked ORDER BY directory_position
    OFFSET (SELECT (page - 1)::bigint * p_page_size FROM pagination) LIMIT p_page_size
  )
  SELECT
    (SELECT total FROM pagination), (SELECT page FROM pagination),
    COALESCE((
      SELECT jsonb_agg(to_jsonb(page_row) - 'school_count' - 'number_value' - 'directory_position' ORDER BY directory_position)
      FROM page_rows AS page_row
    ), '[]'::jsonb),
    COALESCE((
      SELECT jsonb_agg(to_jsonb(school) ORDER BY value = '', value COLLATE "C") FROM school_counts AS school
    ), '[]'::jsonb)
  INTO v_total, v_page, v_items, v_schools;

  RETURN jsonb_build_object(
    'page', v_page,
    'page_size', p_page_size,
    'total', v_total,
    'total_pages', CASE
      WHEN v_total = 0 THEN 0
      ELSE ceil(v_total::numeric / p_page_size)::integer
    END,
    'items', v_items,
    'schools', v_schools,
    'redacted_fields', CASE
      WHEN v_can_read_high_risk THEN '[]'::jsonb
      ELSE jsonb_build_array('member_number', 'auth_email', 'auth_providers')
    END
  );
END
$function$;

REVOKE ALL ON FUNCTION member_review.directory(integer,integer,text,text,text,text,text,text[],text,text,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION member_review.directory(integer,integer,text,text,text,text,text,text[],text,text,boolean) TO authenticated;

CREATE FUNCTION public.admin_list_member_review_directory(
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 50,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_account_status text DEFAULT NULL,
  p_profile_stage text DEFAULT NULL,
  p_record_source text DEFAULT NULL,
  p_schools text[] DEFAULT NULL,
  p_sort text DEFAULT 'default',
  p_school_order text DEFAULT 'default',
  p_summary boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT member_review.directory(p_page, p_page_size, p_search, p_status, p_account_status,
    p_profile_stage, p_record_source, p_schools, p_sort, p_school_order, p_summary)
$$;
REVOKE ALL ON FUNCTION public.admin_list_member_review_directory(integer,integer,text,text,text,text,text,text[],text,text,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_member_review_directory(integer,integer,text,text,text,text,text,text[],text,text,boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
