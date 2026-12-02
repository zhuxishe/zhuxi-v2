// Exercise the real signup, cancellation, receipt, edit-lock and config-version triggers.
import assert from 'node:assert/strict'

process.env.ROUND_REGISTRATION_CAPACITY_FIXTURE = '1'
const { registrationCapacityFixture: f } = await import('./registration-review-gate-pglite.mjs')
const { db, query, read, as, call, createRound, signup, round } = f
const save = (r, oldLimit, newLimit, content = null, revision = 0) =>
  call(11, 'admin_save_round_with_capacity', [round(r), revision, oldLimit, newLimit, content])
const caps = (actor, ...ids) => as(actor, () => query(
  'SELECT * FROM public.get_round_registration_capacities($1) ORDER BY round_id', [ids.map(round)]))
const registration = (actor, n, operation = 'create', token = null) =>
  call(actor, 'manage_my_registration', [round(n), operation, token, 0, {}])
const notices = async () => (await query('SELECT count(*)::int AS n FROM public.community_notifications'))[0].n
const roundData = async (n) => (await query('SELECT to_jsonb(r) AS r FROM public.match_rounds r WHERE id=$1', [round(n)]))[0].r
const newDraft = {
  round_name: '名额测试', purpose: 'registration', survey_start: '2030-01-01', survey_end: '2030-02-01',
  activity_start: '2030-03-01', activity_end: '2030-03-01',
}

try {
  await createRound(1)
  await createRound(2, { purpose: 'matching', config: {} })
  await createRound(3, { status: 'draft' })
  await registration(1, 1)
  const original = await roundData(1)
  const originalNotices = await notices()
  // Use the actual explicit/dynamic audience definition from the deployed migration.
  await db.exec(`DROP FUNCTION private.test_account_round_allowed(uuid,uuid);
    CREATE SCHEMA test_pool_access;
    CREATE TABLE private.test_round_members(round_id uuid,member_id uuid);
    CREATE TABLE test_pool_access.round_formal_player_access(round_id uuid,enabled boolean)`)
  const audience = read('supabase/migrations/20261028134535_test_round_formal_player_access.sql')
  await db.exec(audience.slice(audience.indexOf('CREATE OR REPLACE FUNCTION private.test_account_round_allowed'),
    audience.indexOf('-- The original initializer')))
  await db.exec(`CREATE FUNCTION public.get_my_test_round_ids() RETURNS uuid[] LANGUAGE sql STABLE
    AS $$ SELECT test_pool_access.get_my_test_round_ids() $$`)
  await db.exec(read('supabase/migrations/20261022175617_matching_survey_submission_concurrency.sql'))
  await db.exec(read('supabase/migrations/20261202133407_round_registration_capacity.sql'))
  assert.deepEqual(await roundData(1), original)
  assert.deepEqual(await caps(11, 1, 2, 3), [])
  assert.equal((await query('SELECT count(*)::int AS n FROM round_registration.settings'))[0].n, 0)
  assert.equal(await save(1, null, 2), 0)
  assert.deepEqual(await roundData(1), original)
  assert.equal(await notices(), originalNotices)
  assert.deepEqual(await caps(1, 1), [{ round_id: round(1), capacity: 2, registered_count: 1, is_registered: true }])
  assert.deepEqual(await caps(2, 1), [{ round_id: round(1), capacity: 2, registered_count: 1, is_registered: false }])
  await assert.rejects(save(1, null, 3), /ROUND_CAPACITY_CHANGED/)
  await assert.rejects(save(1, 2, 0), /ROUND_CAPACITY_INVALID/)
  await assert.rejects(call(1, 'admin_save_round_with_capacity', [round(1),0,2,3,null]), /ADMIN_REQUIRED/)

  const second = await registration(2, 1)
  await assert.rejects(registration(3, 1), /ROUND_REGISTRATION_FULL/)
  await assert.rejects(signup(1, 3), /ROUND_REGISTRATION_FULL/)
  assert.equal(await notices(), originalNotices + 1)
  assert.equal((await caps(3, 1))[0].registered_count, 2)
  const editing = await registration(2, 1, 'update', second.updated_at)
  await assert.rejects(save(1, 2, 1, {...original, round_name: '必须回滚'}), e =>
    e.message.includes('ROUND_CAPACITY_BELOW_COUNT') && e.detail === '2')
  assert.deepEqual(await roundData(1), original)
  await registration(2, 1, 'cancel', editing.updated_at)
  const cancelled = (await query('SELECT updated_at::text AS token FROM public.match_round_submissions WHERE round_id=$1 AND member_id=$2',
    [round(1), f.member(2)]))[0].token
  assert.equal((await caps(2, 1))[0].is_registered, false)
  await registration(3, 1)
  await assert.rejects(registration(2, 1, 'rejoin', cancelled), /ROUND_REGISTRATION_FULL/)
  assert.equal(await save(1, 2, 3), 0)
  await registration(2, 1, 'rejoin', cancelled)
  assert.equal((await caps(2, 1))[0].registered_count, 3)
  assert.equal(await notices(), originalNotices + 2)
  await assert.rejects(save(1, 3, 5, {...original, content_config:{...original.content_config, questions: [{id:'changed'}]}}),
    /ROUND_/)
  assert.equal((await caps(2, 1))[0].capacity, 3)
  assert.equal(await save(1, 3, null, {...original, round_name:'同一期活动'}), 1)
  assert.deepEqual(await caps(11, 1), [])
  assert.equal((await roundData(1)).round_name, '同一期活动')
  assert.equal((await roundData(1)).status, original.status)

  await save(2, null, 1)
  const matchArgs = {game_type_pref:'都可以',gender_pref:'都可以',availability:{'2026-11-05':['晚上']},interest_tags:[]}
  const match = await call(4, 'save_my_matching_submission', [round(2),null,null,0,matchArgs])
  await assert.rejects(call(5, 'save_my_matching_submission', [round(2),null,null,0,matchArgs]), /ROUND_REGISTRATION_FULL/)
  await call(4, 'save_my_matching_submission', [round(2),match.id,match.updated_at,0,{...matchArgs,message:'更新'}])
  // A bulk write rolls back as a single unit, including earlier rows and receipts.
  await save(2, 1, 2)
  await assert.rejects(as(null, () => query(`
    INSERT INTO public.match_round_submissions(round_id,member_id,game_type_pref,gender_pref,availability)
    VALUES ($1,$2,'都可以','都可以','{}'),($1,$3,'都可以','都可以','{}')`,
    [round(2),f.member(6),f.member(7)]), 'service_role'), /ROUND_REGISTRATION_FULL/)
  assert.equal((await caps(11, 2))[0].registered_count, 1)
  await save(3, null, 5)
  assert.deepEqual(await caps(4, 3), [])
  assert.equal((await caps(11, 3))[0].capacity, 5)
  await query('UPDATE public.match_rounds SET is_test=true WHERE id=$1',[round(2)])
  assert.deepEqual(await caps(4, 2), [])
  await query('INSERT INTO private.test_round_members VALUES ($1,$2)',[round(2),f.member(4)])
  assert.equal((await caps(4, 2))[0].registered_count, 1)
  await query("UPDATE public.members SET record_scope='archive' WHERE id=$1",[f.member(4)])
  assert.deepEqual(await caps(4, 2), [])
  await query('INSERT INTO test_pool_access.round_formal_player_access VALUES ($1,true)',[round(2)])
  assert.equal((await caps(5, 2))[0].is_registered, false)
  await query('UPDATE public.members SET is_test=true WHERE id=$1',[f.member(5)])
  assert.deepEqual(await caps(5, 2), [])
  assert.deepEqual(await caps(5, 3), [])
  await assert.rejects(as(null, () => query('SELECT * FROM public.get_round_registration_capacities($1)',[[round(1)]]),'anon'), /permission denied/)
  await assert.rejects(as(11, () => query('UPDATE round_registration.settings SET capacity=10')), /permission denied/)
  await assert.rejects(call(4, 'admin_create_capped_round', [newDraft,2]), /ADMIN_REQUIRED/)
  await assert.rejects(call(11,'admin_create_capped_round',[{...newDraft,purpose:'announcement'},1]), /ROUND_CAPACITY_INVALID/)
  const draft = await call(11,'admin_create_capped_round',[newDraft,30])
  assert.equal((await query('SELECT capacity FROM round_registration.settings WHERE round_id=$1',[draft]))[0].capacity,30)
  await assert.rejects(query("UPDATE public.match_rounds SET purpose='announcement' WHERE id=$1",[draft]),/ROUND_CAPACITY_UNAVAILABLE/)
  console.log('PASS registration capacity: existing rounds, admin atomic edits, audience, real matching and registration RPCs, full/withdraw/rejoin, roster imports and receipt deduplication')
} finally {
  await db.close()
}
