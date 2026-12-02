-- Capacity belongs to the signup round without changing its questionnaire or matching snapshot.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';

CREATE SCHEMA round_registration AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA round_registration FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA round_registration TO authenticated;

-- Missing and NULL both mean unlimited. No historical rounds or submissions are backfilled.
-- An active write lazily creates a locking row; retaining it when unlimited also protects
-- concurrent first-time enabling and snapshots at REPEATABLE READ.
CREATE TABLE round_registration.settings (
  round_id uuid PRIMARY KEY REFERENCES public.match_rounds(id) ON DELETE CASCADE,
  capacity integer CHECK (capacity > 0)
);
ALTER TABLE round_registration.settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON round_registration.settings FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION round_registration.lock_capacity(p_round_id uuid)
RETURNS integer LANGUAGE sql VOLATILE SET search_path = '' AS $$
  INSERT INTO round_registration.settings AS s (round_id) VALUES (p_round_id)
  ON CONFLICT (round_id) DO UPDATE SET capacity = s.capacity
  RETURNING capacity
$$;

CREATE FUNCTION round_registration.enforce_capacity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  seat_limit integer;
BEGIN
  -- AFTER INSERT/UPDATE checks the actual outcome of an upsert. Editing an active
  -- submission and idempotent replays do not consume a seat, even at capacity.
  IF NEW.cancelled_at IS NOT NULL OR (TG_OP = 'UPDATE' AND OLD.cancelled_at IS NULL
    AND OLD.round_id = NEW.round_id) THEN RETURN NULL; END IF;
  -- Take the parent lock before the capacity lock, as the admin save and signup guards do.
  PERFORM 1 FROM public.match_rounds WHERE id = NEW.round_id FOR KEY SHARE;
  seat_limit := round_registration.lock_capacity(NEW.round_id);
  IF seat_limit IS NOT NULL AND
    (SELECT count(*) FROM public.match_round_submissions
     WHERE round_id = NEW.round_id AND cancelled_at IS NULL) > seat_limit THEN
    RAISE EXCEPTION 'ROUND_REGISTRATION_FULL' USING ERRCODE = 'PT409';
  END IF;
  RETURN NULL;
END;
$$;
-- Roster supplementation can already hold the review-settings lock when it makes
-- a signup. Take the capacity lock after the automatic roster and receipt triggers
-- on player signups as well, so concurrent paths never reverse that order.
CREATE TRIGGER zz_check_registration_capacity
  AFTER INSERT OR UPDATE OF cancelled_at, round_id ON public.match_round_submissions
  FOR EACH ROW EXECUTE FUNCTION round_registration.enforce_capacity();

CREATE FUNCTION round_registration.read_capacities(p_round_ids uuid[])
RETURNS TABLE(round_id uuid, capacity integer, registered_count integer, is_registered boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH viewer AS MATERIALIZED (
    SELECT auth.uid() AS uid, private.member_master_is_admin() AS admin,
      private.profile_current_approved_member_id() AS member_id
  )
  SELECT r.id, s.capacity, a.count::integer, a.registered
  FROM viewer v JOIN public.match_rounds r ON r.id = ANY(p_round_ids)
  JOIN round_registration.settings s ON s.round_id = r.id AND s.capacity IS NOT NULL
  CROSS JOIN LATERAL (
    SELECT count(*) AS count, coalesce(bool_or(m.member_id = v.member_id), false) AS registered
    FROM public.match_round_submissions m WHERE m.round_id = r.id AND m.cancelled_at IS NULL
  ) a
  WHERE v.uid IS NOT NULL AND r.deleted_at IS NULL AND r.purpose IN ('matching', 'registration')
    AND (v.admin OR (v.member_id IS NOT NULL AND r.status IN ('open','closed','matched')
      AND CASE WHEN r.is_test THEN r.id = ANY(public.get_my_test_round_ids())
               ELSE private.test_account_round_allowed(r.id,v.member_id) END))
$$;

CREATE FUNCTION public.get_round_registration_capacities(p_round_ids uuid[])
RETURNS TABLE(round_id uuid, capacity integer, registered_count integer, is_registered boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM round_registration.read_capacities(p_round_ids)
$$;

CREATE FUNCTION round_registration.create_capped_round(p_round jsonb, p_capacity integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  admin_id uuid := private.member_master_current_admin_id();
  new_id uuid;
  round_purpose text := coalesce(p_round->>'purpose','matching');
BEGIN
  IF auth.uid() IS NULL OR admin_id IS NULL THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF p_capacity IS NULL OR p_capacity < 1 OR round_purpose NOT IN ('registration','matching') THEN
    RAISE EXCEPTION 'ROUND_CAPACITY_INVALID' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.match_rounds
    (round_name,purpose,survey_start,survey_end,activity_start,activity_end,status,created_by)
    VALUES (p_round->>'round_name', round_purpose, (p_round->>'survey_start')::timestamptz,
      (p_round->>'survey_end')::timestamptz, (p_round->>'activity_start')::date,
      (p_round->>'activity_end')::date,'draft',admin_id)
    RETURNING id INTO new_id;
  INSERT INTO round_registration.settings(round_id, capacity) VALUES (new_id, p_capacity);
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.admin_create_capped_round(p_round jsonb, p_capacity integer)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT round_registration.create_capped_round(p_round,p_capacity)
$$;

CREATE FUNCTION round_registration.save_round(p_round_id uuid, p_expected_revision integer,
  p_expected_capacity integer, p_capacity integer, p_content jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.match_rounds%ROWTYPE;
  previous_capacity integer;
  occupied integer;
BEGIN
  IF auth.uid() IS NULL OR NOT private.member_master_is_admin() THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF p_capacity <= 0 THEN RAISE EXCEPTION 'ROUND_CAPACITY_INVALID' USING ERRCODE='22023'; END IF;
  SELECT * INTO r FROM public.match_rounds WHERE id = p_round_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROUND_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF r.config_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'ROUND_CONFIG_CHANGED' USING ERRCODE = 'PT409'; END IF;
  IF p_capacity IS NOT NULL AND coalesce(p_content->>'purpose',r.purpose) NOT IN ('registration','matching') THEN
    RAISE EXCEPTION 'ROUND_CAPACITY_UNAVAILABLE' USING ERRCODE = '22023'; END IF;

  previous_capacity := round_registration.lock_capacity(p_round_id);
  IF previous_capacity IS DISTINCT FROM p_expected_capacity THEN
    RAISE EXCEPTION 'ROUND_CAPACITY_CHANGED' USING ERRCODE = 'PT409'; END IF;
  IF p_capacity IS DISTINCT FROM previous_capacity THEN
    IF p_capacity IS NOT NULL THEN
      SELECT count(*) INTO occupied FROM public.match_round_submissions
        WHERE round_id = p_round_id AND cancelled_at IS NULL;
      IF occupied > p_capacity THEN
        RAISE EXCEPTION 'ROUND_CAPACITY_BELOW_COUNT' USING ERRCODE = 'PT409', DETAIL = occupied::text;
      END IF;
    END IF;
    UPDATE round_registration.settings SET capacity = p_capacity WHERE round_id = p_round_id;
  END IF;
  -- Only an actual content edit enters the original round/content triggers.
  IF p_content IS NOT NULL THEN
    UPDATE public.match_rounds SET round_name = p_content->>'round_name', purpose = p_content->>'purpose',
      content_config = p_content->'content_config', survey_start = (p_content->>'survey_start')::timestamptz,
      survey_end = (p_content->>'survey_end')::timestamptz, activity_start = (p_content->>'activity_start')::date,
      activity_end = (p_content->>'activity_end')::date
      WHERE id = p_round_id RETURNING config_revision INTO r.config_revision;
  END IF;
  RETURN r.config_revision;
END;
$$;

CREATE FUNCTION public.admin_save_round_with_capacity(p_round_id uuid, p_expected_revision integer,
  p_expected_capacity integer, p_capacity integer, p_content jsonb)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT round_registration.save_round(p_round_id,p_expected_revision,p_expected_capacity,p_capacity,p_content)
$$;

-- An old admin tab cannot silently convert an independently capped round to an announcement.
CREATE FUNCTION round_registration.guard_purpose()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM round_registration.settings WHERE round_id = NEW.id AND capacity IS NOT NULL) THEN
    RAISE EXCEPTION 'ROUND_CAPACITY_UNAVAILABLE' USING ERRCODE = 'PT409'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_registration_capacity_purpose BEFORE UPDATE OF purpose ON public.match_rounds
  FOR EACH ROW WHEN (NEW.purpose = 'announcement' AND OLD.purpose IS DISTINCT FROM NEW.purpose)
  EXECUTE FUNCTION round_registration.guard_purpose();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA round_registration FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_round_registration_capacities(uuid[]), public.admin_create_capped_round(jsonb,integer),
  public.admin_save_round_with_capacity(uuid,integer,integer,integer,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION round_registration.read_capacities(uuid[]), public.get_round_registration_capacities(uuid[]),
  round_registration.create_capped_round(jsonb,integer), public.admin_create_capped_round(jsonb,integer),
  round_registration.save_round(uuid,integer,integer,integer,jsonb),
  public.admin_save_round_with_capacity(uuid,integer,integer,integer,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
