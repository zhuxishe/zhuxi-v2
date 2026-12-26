// No external services. Apply the migration over the released score system.
import assert from 'node:assert/strict'
import { setupProfiles, seedReviews } from './peer-publications-fixture.mjs'
import { seedParticipation, republishGroup } from './admin-peer-participation-fixture.mjs'

process.env.ROUND_REGISTRATION_CAPACITY_FIXTURE = '1'
const { registrationCapacityFixture: f } = await import('./registration-review-gate-pglite.mjs')
const { db, query, call, read, member, round, as } = f
const migration = 'supabase/migrations/20261226073624_admin_peer_participation.sql'
const list = (sort = 'participation_count', direction = 'desc', page = 1, size = 30, status = 'all', filter = 'all', search = '') =>
  call(10, 'admin_list_member_peer_scores', [search, page, size, sort, direction, status, 'all', filter])
const detail = (n, validity = 'valid', id = null) =>
  call(10, 'admin_get_member_peer_score_detail', [member(n), validity, 1, 1, id && round(id)])
const ids = result => result.members.map(r => r.member_id)
const status = async (m, n, expected) => {
  const row = (await detail(m)).activity_summaries.find(r => r.round_id === round(n))
  assert.equal(row?.participation_status, expected, 'member ' + m + ' / round ' + n)
}
const playerData = async () => {
  const out = []
  for (let n = 1; n <= 14; n++) {
    const me = await call(n, 'get_my_profile_summary')
    const other = await call(n === 1 ? 2 : 1, 'get_community_member_profile_metrics', [me.community_profile_id])
    const recent = await call(n, 'get_my_peer_activities')
    out.push({ me, other, recent })
  }
  return out
}

try {
  await setupProfiles(f)
  await seedReviews(f)
  await db.exec(read('supabase/migrations/20261226062214_peer_publications.sql'))
  await call(null, 'refresh_peer_publications', [], 'service_role')
  await seedParticipation(f)
  const previous = await playerData()
  const baseline = await call(10, 'admin_list_member_peer_scores')
  await db.exec(read(migration))
  assert.deepEqual(await playerData(), previous)
  const latest = await call(10, 'admin_list_member_peer_scores')
  const withoutNewCount = latest.members.map(row => {
    const old = {...row}
    delete old.participation_count
    return old
  })
  assert.deepEqual({ ...latest, members: withoutNewCount }, baseline)
  console.log('PASS publication, player summary, recent activities, community and default sort unchanged')

  for (const n of [1, 11, 12]) {
    const error = n === 11 ? /PEER_SUPER_ADMIN_REQUIRED/ : /PEER_ADMIN_REQUIRED/
    await assert.rejects(call(n, 'admin_list_member_peer_scores'), error)
    await assert.rejects(call(n, 'admin_get_member_peer_score_detail', [member(1)]), error)
  }
  for (const role of ['anon', 'service_role']) {
    await assert.rejects(call(null, 'admin_list_member_peer_scores', [], role), /permission denied/)
    await assert.rejects(call(null, 'admin_get_member_peer_score_detail', [member(1)], role), /permission denied/)
  }
  await assert.rejects(as(10, () => query('SELECT * FROM unified_peer_review.participation_rows($1)', [[member(1)]])),
    /permission denied/)
  await as(10, async () => {
    await db.exec('SET TRANSACTION READ ONLY')
    await query('SELECT public.admin_list_member_peer_scores(), public.admin_get_member_peer_score_detail($1)', [member(1)])
  })
  await assert.rejects(list('bad_sort'), /PEER_DIRECTORY_FILTER_INVALID/)
  console.log('PASS both admin reads retain super-admin restrictions and read-only access')

  for (const [m, n, outcome] of [
    [3, 1, 'cancelled'], [7, 2, 'excluded'], [13, 4, 'cancelled'], [14, 4, 'participated'],
    [14, 5, 'not_ended'], [14, 6, 'draft'], [14, 7, undefined], [14, 8, undefined],
    [14, 9, 'participated'], [14, 10, 'not_ended'], [1, 11, 'unmatched'], [2, 11, 'participated'],
    [13, 11, 'participated'], [4, 11, 'participated'], [6, 11, 'excluded'], [1, 12, 'unmatched'],
    [2, 13, 'not_ended'], [2, 14, 'not_ended'], [13, 19, 'unmatched'], [13, 21, 'not_registered'],
  ]) await status(m, n, outcome)
  await call(11, 'admin_restore_unified_review_registration', [round(4), member(13), '核实后恢复报名'])
  await status(13, 4, 'participated')
  assert.equal((await detail(13)).summary.participation_count, 2)
  console.log('PASS event end, fallback dates, Tokyo day, cancellation/restore, supplements, drafts and exclusions')
  console.log('PASS current published match, manual attendance, unassigned, withdrawn and cancelled results')

  const declare = (n, m) => call(m, 'player_declare_activity_not_played', [round(n), 'schedule', '', [], 0])
  const decide = (decision, version) =>
    call(11, 'admin_decide_activity_not_played', [round(15), member(5), decision, version, '工作人员核实未成行'])
  await declare(15, 5)
  await status(5, 15, 'participated')
  await decide('exempt', 1)
  await status(5, 15, 'not_played')
  await status(14, 15, 'participated')
  await decide('rejected', 2)
  await status(5, 15, 'participated')
  await declare(16, 5)
  await declare(16, 14)
  for (const n of [5, 14]) await status(n, 16, 'not_played')
  console.log('PASS pending, staff confirmation, rejection and full-group not-played decisions')

  assert.equal((await detail(3)).summary.activity_count, 1)
  const expectedCounts = [4, 4, 0, 4, 4, 3, 2, 3, 3, 0, 0, 0, 2, 7]
  for (const row of (await list()).members) {
    const n = Number(row.member_id.slice(-12))
    const d = await detail(n, 'invalid', 1)
    assert.equal(row.participation_count, expectedCounts[n - 1], 'member ' + n)
    assert.equal(d.summary.participation_count, row.participation_count)
    assert.equal(row.activity_count, previous[n - 1].me.activity_count)
    assert.equal(d.summary.activity_count, row.activity_count)
    assert.equal(d.activity_summaries.filter(a => a.participation_status === 'participated').length, row.participation_count)
    assert.doesNotMatch(JSON.stringify(row), /participation_status|registration_status|roster_source/)
  }
  console.log('PASS totals agree across the list and full activity history under detail filters')
  for (const sort of ['activity_count', 'participation_count']) for (const direction of ['asc', 'desc']) {
    const rows = await list(sort, direction)
    const sorted = rows.members.slice().sort((a, b) => (a[sort] - b[sort]) * (direction === 'asc' ? 1 : -1)
      || (a.full_name < b.full_name ? -1 : a.full_name > b.full_name ? 1 : a.member_id.localeCompare(b.member_id)))
    assert.deepEqual(rows.members, sorted)
    const paged = []
    for (let p = 1; p <= 5; p++) paged.push(...ids(await list(sort, direction, p, 3)))
    assert.deepEqual(paged, ids(rows))
  }
  assert.equal((await list()).members[0].member_id, member(14))
  assert.deepEqual(ids(await list('participation_count', 'desc', 1, 30, 'unrated', 'locked', '测试成员14')), [member(14)])
  assert.deepEqual(ids(await list('participation_count', 'asc', 1, 30, 'ready', 'published')), [member(1)])
  assert.deepEqual(await playerData(), previous)
  console.log('PASS both count sorts handle zero ratings, pagination, search, sample and publication filters')

  await decide('exempt', 3)
  await status(5, 15, 'not_played')
  await republishGroup(f, 15)
  await status(5, 15, 'participated')
  await status(14, 15, 'participated')
  assert.equal((await detail(5)).summary.participation_count, 4)
  await call(11, 'admin_decide_activity_not_played', [round(16), member(5), 'rejected', 1, '核对后驳回本人的申报'])
  await status(5, 16, 'participated')
  await status(14, 16, 'not_played')
  // Some historical accounts are not linked. A confirmed assignment is still evidence.
  await query('UPDATE public.members SET user_id=NULL WHERE id=$1', [member(14)])
  await status(14, 15, 'participated')
  await status(14, 16, 'not_played')
  assert.equal((await detail(14)).summary.participation_count, 7)
  console.log('PASS republished group supersedes stale not-played decisions, including unbound accounts')
} catch (error) {
  console.error(error.message, error.where ?? '', error.internalQuery ?? '', error.stack?.split('\n').slice(0, 9).join('\n'))
  process.exitCode = 1
} finally {
  await db.close()
}
