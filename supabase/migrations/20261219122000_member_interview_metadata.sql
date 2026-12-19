-- Interview metadata is maintained deliberately on the application. An
-- evaluation's creation timestamp and author describe that evaluation only.
-- Keep the original trigger binding for existing callers and restore paths.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';

CREATE OR REPLACE FUNCTION public.sync_attractiveness_score()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $function$
BEGIN
  RETURN NEW;
END;
$function$;

-- Both changes use the same authenticated, audited section writer. Its first
-- call locks the member until commit and checks the version shown in the UI.
-- A second (optional) write must use the version returned by the first.
CREATE FUNCTION public.admin_save_member_interview(
  p_member_id uuid, p_evaluation jsonb, p_reason text, p_expected_updated_at timestamptz,
  p_date_change jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $function$
DECLARE
  v_result jsonb;
  v_fields constant text[] := ARRAY[
    'communication', 'articulation', 'enthusiasm', 'sincerity', 'social_comfort',
    'humor', 'emotional_stability', 'boundary_respect', 'team_orientation',
    'interest_alignment', 'japanese_ability', 'time_commitment',
    'leadership_potential', 'openness', 'responsibility', 'first_impression',
    'overall_recommendation', 'risk_level', 'risk_notes', 'interviewer_notes'
  ];
BEGIN
  IF p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'MEMBER_MASTER_VERSION_CONFLICT' USING ERRCODE = '40001';
  END IF;
  IF jsonb_typeof(p_evaluation) IS DISTINCT FROM 'object'
     OR NOT (p_evaluation ?& v_fields) OR (p_evaluation - v_fields) <> '{}'::jsonb
     OR jsonb_typeof(p_date_change) IS DISTINCT FROM 'object'
     OR (p_date_change - 'interview_date') <> '{}'::jsonb THEN
    RAISE EXCEPTION 'MEMBER_MASTER_PAYLOAD_INVALID' USING ERRCODE = '22023';
  END IF;
  v_result := public.admin_update_member_section(
    p_member_id, 'interview_evaluation', p_evaluation, p_reason, p_expected_updated_at
  );
  IF p_date_change ? 'interview_date' THEN
    v_result := public.admin_update_member_section(
      p_member_id, 'application', p_date_change, p_reason, (v_result->>'updated_at')::timestamptz
    );
  END IF;
  RETURN jsonb_build_object('member_id', p_member_id, 'updated_at', v_result->'updated_at');
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_save_member_interview(uuid,jsonb,text,timestamptz,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_member_interview(uuid,jsonb,text,timestamptz,jsonb)
  TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
