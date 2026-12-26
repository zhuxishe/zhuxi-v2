import assert from 'node:assert/strict'

export async function checkActivities({ db, call, query, as, round, member }) {
  const activityName = 'get_my_peer_activities'
  const activities = actor => call(actor, activityName)
  const expected = await query(`SELECT id, round_name AS title, activity_start::text AS activity_date
    FROM public.match_rounds ORDER BY activity_start DESC`)
  assert.deepEqual(expected.map(row => row.id), [round(3), round(2), round(1)])
  assert.deepEqual(await activities(1), expected)
  assert.deepEqual(await activities(2), expected) // One evaluator across three rounds.
  assert.deepEqual(await activities(3), [expected[2]]) // Three evaluators in one round.
  for (const actor of [4, 6, 7, 8, 9, 10, 14]) assert.deepEqual(await activities(actor), [])
  for (const role of ['anon', 'service_role']) {
    await assert.rejects(call(null, activityName, [], role), /permission denied/)
  }
  // No target parameter, even if the caller is an administrator.
  await assert.rejects(call(10, activityName, [member(1)]), /does not exist/)
  await as(3, async () => {
    await db.exec('SET TRANSACTION READ ONLY')
    const [{ payload }] = await query('SELECT public.get_my_peer_activities() payload')
    assert.deepEqual(payload, [expected[2]])
  })
  await query('UPDATE public.members SET is_test=true WHERE id=$1', [member(4)])
  assert.deepEqual(await activities(2), [])
  assert.deepEqual(await activities(1), [expected[0]])
  await query('UPDATE public.members SET is_test=false WHERE id=$1', [member(4)])
  await query('UPDATE public.match_rounds SET is_test=true WHERE id=$1', [round(1)])
  assert.deepEqual(await activities(3), [])
  await query('UPDATE public.match_rounds SET is_test=false WHERE id=$1', [round(1)])
  console.log('PASS current player activities only, ordered, deduplicated and returned without review data')
}

export async function checkFirstRating({ call, rate, check, round }) {
  const row = await rate(4, 6, 2, 3)
  await check(6, 'accumulating')
  assert.deepEqual((await call(6, 'get_my_peer_activities')).map(r => r.id), [round(2)])
  await call(11, 'admin_moderate_round_peer_review', [row.id, false, row.version, '撤回唯一一条有效评分'])
  await check(6, 'locked')
  assert.deepEqual(await call(6, 'get_my_peer_activities'), [])
  console.log('PASS first valid incoming score unlocks accumulation and removing the last locks it again')
}

export async function checkBatchRollback({ db, query, refresh, check }) {
  // Reject the first snapshot write after the run has claimed its calendar day.
  await db.exec(`
    CREATE FUNCTION private.fail_peer_run() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'TEST_FAILED_RUN'; END;
    $$;
    CREATE TRIGGER test_failed_run BEFORE INSERT ON private.peer_publications
      FOR EACH ROW EXECUTE FUNCTION private.fail_peer_run();
  `)
  await assert.rejects(refresh(), /TEST_FAILED_RUN/)
  assert.deepEqual(await query('SELECT * FROM private.peer_publication_runs'), [])
  assert.deepEqual(await query('SELECT * FROM private.peer_publications'), [])
  await check(1, 'accumulating')
  await db.exec('DROP TRIGGER test_failed_run ON private.peer_publications; DROP FUNCTION private.fail_peer_run()')
  console.log('PASS failed batch rolls back the daily claim, enabling a retry')
}

// PGlite has no background worker. Exercise the real migration with a recording
// implementation of the pg_cron API; assert SQL registration, not job delivery.
export async function installCronRecorder(db) {
  await db.exec(`
    CREATE SCHEMA cron;
    CREATE TABLE cron.test_jobs(jobname text, schedule text, command text);
    CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO cron.test_jobs VALUES ($1,$2,$3) RETURNING 1::bigint
    $$;
  `)
}

export async function checkSchedule({ db, read, query }) {
  const migration = read('supabase/migrations/20261226062343_peer_publication_schedule.sql')
  const sql = migration.replace('CREATE EXTENSION IF NOT EXISTS pg_cron;', '')
  assert.notEqual(sql, migration)
  await installCronRecorder(db)
  await query("SELECT set_config('cron.timezone','Europe/London',false)")
  await assert.rejects(db.exec(sql), /Unexpected cron.timezone/)
  await db.exec('ROLLBACK')
  assert.deepEqual(await query('SELECT * FROM cron.test_jobs'), [])
  assert.deepEqual(await query('SELECT * FROM private.peer_publication_runs'), [])
  for (const [zone, schedule] of [['UTC', '0 18 * * *'], ['GMT', '0 18 * * *'], ['Asia/Tokyo', '0 3 * * *']]) {
    await query("SELECT set_config('cron.timezone',$1,false)", [zone])
    await db.exec(sql)
    assert.deepEqual(await query('DELETE FROM cron.test_jobs RETURNING *'),
      [{ jobname: 'peer-publications-daily-jst', schedule, command: 'SELECT public.refresh_peer_publications()' }])
    const runs = await query(`SELECT day=((now() AT TIME ZONE 'Asia/Tokyo') - interval '3 hours')::date AS current_batch
      FROM private.peer_publication_runs`)
    assert.deepEqual(runs, [{ current_batch: true }])
    assert.deepEqual(await query('SELECT version FROM private.peer_publications'), [{ version: 1 }])
  }
  console.log('PASS first publication initialized exactly once, 03:00 JST registration, unsupported timezone rejected')
}
