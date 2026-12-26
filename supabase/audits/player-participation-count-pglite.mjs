// Exercise player reads over the same isolated cases as the admin directory.
// No production project, member or authentication token is used.
import assert from 'node:assert/strict'
import { setupProfiles, seedReviews } from './peer-publications-fixture.mjs'
import { seedParticipation, republishGroup } from './admin-peer-participation-fixture.mjs'
import { checkPrivacy, checkLongHistory } from './player-participation-checks.mjs'

process.env.ROUND_REGISTRATION_CAPACITY_FIXTURE = '1'
const { registrationCapacityFixture: f } = await import('./registration-review-gate-pglite.mjs')
const { db, query, call, read, member, round } = f
const own = n => call(n, 'get_my_profile_summary')
const community = (actor, id) => call(actor, 'get_community_member_profile_metrics', [id])
const recent = n => call(n, 'get_my_participated_activities')
const rated = n => call(n, 'get_my_peer_activities')
const rows = async () => (await call(10, 'admin_list_member_peer_scores')).members
const publication = async n => (await call(10, 'admin_peer_publications', [[member(n)]]))[0]
const refresh = () => call(null, 'refresh_peer_publications', [], 'service_role')
async function snapshot(n) {
  const self = await own(n)
  return { self, other: await community(n === 1 ? 2 : 1, self.community_profile_id), rated: await rated(n) }
}
const ids = async n => (await recent(n)).map(a => a.id).sort()
async function check(n, count, state, score = null) {
  const { self, other } = await snapshot(n)
  for (const row of [self, other]) {
    assert.equal(row.activity_count_basis, 'participated')
    assert.deepEqual([row.activity_count, row.compatibility_state, row.compatibility_score],
      [count, state, score], 'member ' + n)
  }
  const item = (await rows()).find(r => r.member_id === member(n))
  assert.equal(count, item.participation_count)
  assert.equal((await publication(n)).activity_count, item.activity_count)
  assert.equal((await recent(n)).length, Math.min(count, 50))
}
async function sourceTables() {
  const result = {}
  for (const name of ['private.round_peer_reviews', 'private.round_peer_review_participants',
    'private.peer_publications', 'private.peer_publication_history', 'private.peer_publication_runs',
    'public.match_results', 'public.match_round_submissions', 'public.member_dynamic_stats', 'public.activity_records']) {
    result[name] = await query('SELECT to_jsonb(t) AS row FROM ' + name + ' t ORDER BY 1')
  }
  return result
}

try {
  await setupProfiles(f)
  const { rate, decisive } = await seedReviews(f)
  await rate(4, 7, 3, 4.5)
  await rate(5, 8, 1, 5)
  await rate(4, 8, 2, 4.5)
  await db.exec(read('supabase/migrations/20261226062214_peer_publications.sql'))
  await refresh()
  await seedParticipation(f)
  await db.exec(read('supabase/migrations/20261226073624_admin_peer_participation.sql'))
  const before = new Map(), directory = await rows(), original = await sourceTables()
  assert.equal(directory.length, 14)
  for (let n = 1; n <= 14; n++) before.set(member(n), await snapshot(n))
  await db.exec(read('supabase/migrations/20261226083226_player_participation_count.sql'))
  assert.deepEqual(await rows(), directory)
  assert.deepEqual(await sourceTables(), original)
  console.log('PASS existing admin directory, history, attendance records, reviews, matches and publication tables unchanged')

  for (const { member_id: id, participation_count: count, activity_count: reviewCount } of directory) {
    const n = Number(id.slice(-12)), old = before.get(id), now = await snapshot(n)
    for (const key of ['self', 'other']) {
      assert.equal(old[key].activity_count, reviewCount)
      assert.deepEqual(now[key], { ...old[key], activity_count: count, activity_count_basis: 'participated' })
    }
    assert.deepEqual(now.rated, old.rated)
    const detail = await call(10, 'admin_get_member_peer_score_detail', [id])
    const expected = detail.activity_summaries.filter(r => r.participation_status === 'participated')
      .map(r => ({ id: r.round_id, title: r.round_name, activity_date: r.activity_start }))
    assert.equal(expected.length, count)
    assert.deepEqual(await recent(n), expected, 'recent activities for member ' + n)
  }
  console.log('PASS every profile and community count matches admin participation, old rated API and other fields unchanged')

  await check(7, 2, 'accumulating')
  assert.deepEqual((await rated(7)).map(a => a.id), [round(3)])
  assert.deepEqual(await ids(7), [round(1), round(3)])
  await check(8, 3, 'accumulating') // Two reviewers, three participations but only two rated events.
  assert.equal((await rated(8)).length, 2)
  const summary = await call(10, 'admin_get_member_peer_score', [member(8)])
  assert.deepEqual([summary.reviewer_count, summary.activity_count, summary.eligible_for_publication], [2, 2, false])
  await check(2, 4, 'accumulating') // Three rated events, one reviewer.
  await check(3, 0, 'accumulating') // Cancelled, but a valid rating survives.
  await check(4, 4, 'locked') // Gave several scores but received none.
  await check(1, 4, 'published', 3.3)
  await check(10, 0, 'locked')
  console.log('PASS two participated / one rated, no incoming scores, one reviewer, zero participation and weighted published score')

  await check(13, 1, 'locked')
  assert.deepEqual(await ids(13), [round(11)])
  await call(11, 'admin_restore_unified_review_registration', [round(4), member(13), '已核对补录名单'])
  assert.deepEqual(await ids(13), [round(4), round(11)])
  await check(13, 2, 'locked')
  assert.deepEqual(await ids(14), [4, 9, 11, 15, 16, 17, 18, 20].map(round))
  console.log('PASS manual matching supplement, cancellation and restoration, deduplication, draft/test/deleted and unfinished rounds')

  const declare = (n, m) => call(m, 'player_declare_activity_not_played', [round(n), 'schedule', '', [], 0])
  await declare(15, 5)
  await check(5, 5, 'locked')
  await call(11, 'admin_decide_activity_not_played', [round(15), member(5), 'exempt', 1, '确定本次未成行'])
  await check(5, 4, 'locked')
  await republishGroup(f, 15)
  await check(5, 5, 'locked')
  for (const m of [5, 14]) await declare(16, m)
  await check(5, 4, 'locked')
  await check(14, 7, 'locked')
  console.log('PASS pending, approved and unanimous not-played reports, with current publication taking precedence')

  const setMode = async (mode, score = null) => call(10, 'admin_set_peer_publication',
    [member(1), mode, score, '检查分数管理权限', '内部记录', (await publication(1)).version])
  await setMode('manual', 4.6)
  await check(1, 4, 'published', 4.6)
  await setMode('paused')
  await check(1, 4, 'accumulating')
  await setMode('auto')
  await check(1, 4, 'published', 3.3)
  await assert.rejects(call(10, 'admin_set_peer_publication', [member(4), 'manual', 5, '只有参与没有评分', '', 0]),
    /PEER_NOT_PUBLISHED/)
  const moderate = (valid, version) => call(11, 'admin_moderate_round_peer_review',
    [decisive.id, valid, version, '复核第三场收到的评分'])
  const revoked = await moderate(false, decisive.version)
  await check(1, 4, 'accumulating')
  assert.equal((await rated(1)).length, 2)
  // Advance only the isolated fixture's batch marker.
  await query('DELETE FROM private.peer_publication_runs')
  await refresh()
  await moderate(true, revoked.version)
  await check(1, 4, 'accumulating')
  await query('DELETE FROM private.peer_publication_runs')
  await refresh()
  await check(1, 4, 'published', 3.3)
  await check(8, 3, 'accumulating')
  console.log('PASS manual, paused and automatic display, third rated event revoked and restored at next publication')
  await checkPrivacy({ ...f, own, community, recent })
  await checkLongHistory({ ...f, recent, check })
} catch (error) {
  console.error(error.message, error.where ?? '', error.internalQuery ?? '', error.stack?.split('\n').slice(0, 9).join('\n'))
  process.exitCode = 1
} finally {
  await db.close()
}
