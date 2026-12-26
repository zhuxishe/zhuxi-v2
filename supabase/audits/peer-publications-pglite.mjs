// Isolated SQL integration. Replays real review, moderation and profile reads.
// One connection tests stale versions and retries, not competing transactions.
import assert from 'node:assert/strict'
import { setupProfiles, seedReviews } from './peer-publications-fixture.mjs'
import { checkPublicationAdmin } from './peer-publications-admin.mjs'
import { checkActivities, checkFirstRating, checkBatchRollback, checkSchedule } from './peer-publications-operations.mjs'

process.env.ROUND_REGISTRATION_CAPACITY_FIXTURE = '1'
const { registrationCapacityFixture: f } = await import('./registration-review-gate-pglite.mjs')
const { db, query, read, as, call, member } = f
const self = n => call(n, 'get_my_profile_summary')
const community = (actor, profileId) => call(actor, 'get_community_member_profile_metrics', [profileId])
const refresh = () => call(null, 'refresh_peer_publications', [], 'service_role')
const nextBatch = async () => {
  // Avoid changing the system clock. Remove just the test run's idempotency key.
  await query('DELETE FROM private.peer_publication_runs')
  return refresh()
}
const current = async n => (await call(10, 'admin_peer_publications', [[member(n)]]))[0]
const check = async (n, state, score = null) => {
  const own = await self(n)
  const other = await community(13, own.community_profile_id)
  for (const payload of [own, other]) {
    assert.deepEqual([payload.compatibility_state, payload.compatibility_score], [state, score], 'display for ' + n)
    assert.equal(payload.compatibility_status, state === 'published' ? 'published' : 'pending')
    assert.doesNotMatch(JSON.stringify(payload),
      /manual_score|auto_score|internal_note|score_source|reviewer|review_count|history|旧人工内部备注|评论不公开|保密原因|内部测试/)
  }
  assert.equal(own.full_name, '测试成员' + n)
  assert.equal(own.quiz_complete, true)
  assert.equal(other.profile_id, own.community_profile_id)
  assert.equal(other.activity_count, own.activity_count)
  const summary = await call(10, 'admin_get_member_peer_score', [member(n)])
  assert.equal(own.activity_count, summary.activity_count)
  assert.ok(!('member_id' in other))
  const admin = await current(n)
  assert.equal(admin.activity_count, summary.activity_count)
  assert.deepEqual([admin.state, admin.score], [state, score], 'admin disagrees with display for ' + n)
}
const records = async () => query(`SELECT
  (SELECT jsonb_agg(p ORDER BY p.member_id) FROM private.member_profile_metrics p) old_metrics,
  (SELECT jsonb_agg(d ORDER BY d.member_id) FROM public.member_dynamic_stats d) old_stats,
  (SELECT jsonb_agg(a ORDER BY a.id) FROM public.activity_records a) old_activities,
  (SELECT jsonb_agg(r ORDER BY r.id) FROM private.round_peer_reviews r) reviews,
  (SELECT jsonb_agg(s ORDER BY s.id) FROM public.match_results s) matches`)
try {
  await setupProfiles(f)
  const { rate, original, decisive } = await seedReviews(f)
  const before = await records()
  const mine = await self(1)
  assert.equal(mine.compatibility_score, 5)
  assert.equal(mine.activity_count, 36)
  assert.equal((await self(6)).activity_count, 1)
  assert.equal((await self(7)).activity_count, 27)
  assert.equal((await self(7)).compatibility_score, 4.9)
  await db.exec(read('supabase/migrations/20261226062214_peer_publications.sql'))
  assert.deepEqual(await records(), before)
  await check(1, 'accumulating') // Qualifies, but no batch has run.
  await check(2, 'accumulating') // One reviewer, three events.
  await check(3, 'accumulating') // Three reviewers, one event.
  await check(4, 'locked') // Outbound reviews only.
  await check(6, 'locked') // Listed in the old attendance table but never rated.
  await check(7, 'locked') // Historical manual score and automatic group assignment.
  await check(8, 'locked') // No-show.
  await check(9, 'locked') // Future event.
  await check(14, 'locked') // Nothing except a default 5.0.
  await checkActivities(f)
  console.log('PASS distinct reviewed events, independent thresholds, legacy values and first batch boundary')

  const profile = mine.community_profile_id
  await assert.rejects(call(null, 'get_my_profile_summary', [], 'anon'), /permission denied/)
  await assert.rejects(call(null, 'get_community_member_profile_metrics', [profile], 'anon'), /permission denied/)
  await assert.rejects(as(1, () => query('SELECT private.peer_publication($1)', [member(1)])), /permission denied/)
  for (const actor of [1, 10, 11]) await assert.rejects(call(actor, 'refresh_peer_publications'), /permission denied/)
  await assert.rejects(call(null, 'refresh_peer_publications', [], 'anon'), /permission denied/)
  await checkBatchRollback({ ...f, refresh, check })
  await checkSchedule(f)
  assert.equal(await refresh(), 0)
  await check(1, 'published', 3.3)
  await check(2, 'accumulating')
  await check(3, 'accumulating')
  await check(7, 'locked')
  assert.deepEqual(await records(), before)
  await as(13, async () => {
    await db.exec('SET TRANSACTION READ ONLY')
    const [row] = await query('SELECT public.get_my_profile_summary() me, public.get_community_member_profile_metrics($1) p', [profile])
    assert.equal(row.p.compatibility_score, 3.3)
    assert.equal(row.me.compatibility_state, 'locked')
  })
  for (const [blocker, target] of [[13, profile], [1, (await self(13)).community_profile_id]]) {
    await query('INSERT INTO public.community_blocks VALUES($1,$2)', [member(blocker), target])
    assert.equal(await community(13, profile), null)
    await query('DELETE FROM public.community_blocks')
  }
  await query("INSERT INTO public.community_sanctions(member_id,sanction_type) VALUES($1,'permanent_ban')", [member(13)])
  await assert.rejects(community(13, profile), /community membership/i)
  await query('DELETE FROM public.community_sanctions')
  await query("UPDATE public.members SET account_status='closed' WHERE id=$1", [member(1)])
  assert.equal(await community(13, profile), null)
  await assert.rejects(self(1), /Approved player access/)
  await assert.rejects(call(1, 'get_my_peer_activities'), /Approved player access/)
  await query("UPDATE public.members SET account_status='active' WHERE id=$1", [member(1)])
  console.log('PASS both profile RPCs, anonymous access, both directions of blocking and community ban')

  const published = await current(1)
  const edit = await rate(4, 1, 1, 3, original.version)
  assert.equal((await call(10, 'admin_get_member_peer_score', [member(1)])).score, 2.8)
  await check(1, 'published', 3.3)
  assert.equal(await refresh(), 0)
  assert.deepEqual(await current(1), published)
  await nextBatch()
  await check(1, 'published', 2.8)
  console.log('PASS edited score waits for the next batch and same-day reruns do not drift')

  const stable = await records()
  await checkPublicationAdmin({ ...f, current, check, refresh, nextBatch, rate, edit })
  const after = await records()
  assert.deepEqual(after[0].old_metrics, stable[0].old_metrics)
  assert.deepEqual(after[0].old_stats, stable[0].old_stats)
  assert.deepEqual(after[0].old_activities, stable[0].old_activities)
  assert.deepEqual(after[0].matches, stable[0].matches)
  await checkFirstRating({ ...f, check, rate })
  const moderate = (valid, version) =>
    call(11, 'admin_moderate_round_peer_review', [decisive.id, valid, version, '核对实际互评资格'])
  const setMode = async (mode, score) => call(10, 'admin_set_peer_publication',
    [member(1), mode, score, '验证撤销资格', '', (await current(1)).version])
  await setMode('manual', 4.9)
  const off = await moderate(false, decisive.version)
  await check(1, 'accumulating')
  assert.deepEqual((await call(1, 'get_my_peer_activities')).map(r => r.id), [f.round(2), f.round(1)])
  await assert.rejects(setMode('manual', 1), /PEER_NOT_PUBLISHED/)
  await setMode('auto', null)
  await nextBatch()
  await check(1, 'accumulating')
  await moderate(true, off.version)
  await check(1, 'accumulating')
  assert.equal((await call(1, 'get_my_peer_activities')).length, 3)
  await nextBatch()
  await check(1, 'published', 3.3)
  await query('UPDATE public.members SET anonymized_at=now() WHERE id=$1', [member(5)])
  await check(1, 'accumulating')
  assert.equal((await call(1, 'get_my_peer_activities')).length, 2)
  console.log('PASS invalidation, restoration and anonymized reviewer removal')
} catch (error) {
  console.error(error.message, error.where ?? '', error.internalQuery ?? '', error.stack?.split('\n').slice(0, 9).join('\n'))
  process.exitCode = 1
} finally {
  await db.close()
}
