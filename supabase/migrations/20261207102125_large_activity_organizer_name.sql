BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.past_event_reviews
  ADD COLUMN organizer_name text
  CONSTRAINT past_event_reviews_organizer_name_check
    CHECK (organizer_name = btrim(organizer_name)
      AND char_length(organizer_name) BETWEEN 1 AND 80
      AND organizer_name ~ '[^[:space:]]');

NOTIFY pgrst, 'reload schema';

COMMIT;
