-- Supabase pg_cron uses UTC by default. Only schedule after verifying time zone.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE EXTENSION IF NOT EXISTS pg_cron;
DO $schedule$
DECLARE
  zone text := COALESCE(current_setting('cron.timezone',true),'GMT');
  hour text;
BEGIN
  hour := CASE WHEN zone IN ('GMT','UTC','Etc/UTC','Etc/GMT') THEN '18'
               WHEN zone IN ('Asia/Tokyo','Japan','JST') THEN '3' END;
  IF hour IS NULL THEN RAISE EXCEPTION 'Unexpected cron.timezone %',zone; END IF;
  PERFORM cron.schedule('peer-publications-daily-jst', '0 '||hour||' * * *',
    'SELECT public.refresh_peer_publications()');
END;
$schedule$;
-- Initialize the existing cohort once. Subsequent releases run at 03:00 JST.
SELECT public.refresh_peer_publications();
COMMIT;
