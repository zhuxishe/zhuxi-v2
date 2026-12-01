// Actual board, publication and player RPCs against an isolated in-memory Postgres.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'

process.env.MATCHING_BOARD_MEMBER_LOCK_SUITE = '1'
const { boardAuditContext: ctx } = await import('./matching-board-pglite.mjs')
const { db, scalar, role, read, admin, server, adminRole, player, session, round, ids, get, params, persist,
  prepareMatchingRunInput, buildManualAdjustment, temporary } = ctx
const { deepEqual: equal, rejects } = assert

async function proof(version) {
  await server()
  const prep = await scalar('SELECT public.admin_prepare_match_publication($1,$2,$3)', [session, admin, version])
  const auth = await scalar('SELECT public.admin_authorize_match_publication($1,$2,$3,$4)', [session, admin, version, prep.revision_token])
  return auth.preflight_id
}
async function publish(version, token) {
  token ??= await proof(version)
  await adminRole()
  return scalar("SELECT public.admin_publish_checked_match_session($1,$2,'本地发布队长测试',$3)", [session, version, token])
}
async function mine(id) {
  await player(ids.indexOf(id))
  return scalar('SELECT public.get_my_match_captain_results()')
}
const setCaptain = (result, pv, cv, captainId, sessionId = session) => scalar(
  "SELECT public.admin_set_published_match_captain($1,$2,$3,$4,$5,'核对该组的队长安排')",
  [sessionId, result, pv, cv, captainId])
const asLayout = (captains) => ({ waitingDuoIds: [], brokenPairs: [], captains })
const membersOf = (row) => (row.group_members ?? [row.member_a_id, row.member_b_id]).slice().sort()
const assign = (row, captainId) => ({ memberIds: membersOf(row), captainId })
const noticeState = async () => {
  await role()
  return scalar("SELECT jsonb_agg(to_jsonb(n) ORDER BY id) FROM public.community_notifications n")
}

try {
  await role()
  await db.exec(read('supabase/migrations/20261103121145_matching_board_manual_groups_messages.sql'))
  await db.exec(read('supabase/migrations/20261103145800_matching_board_personal_unmatched_messages.sql'))
  const original = await get()
  await role()
  await db.exec(read('supabase/migrations/20261201165101_matching_result_captains.sql'))
  let board = await get()
  equal(board.base_revision, original.base_revision, 'install does not invalidate an existing unassigned draft')
  equal(board.layout.captains, [])
  equal(board.captain_versions, {})
  await role()
  for (const name of ['matching_board.result_captains','matching_board.captain_changes']) {
    for (const user of ['authenticated','anon','service_role']) {
      equal(await scalar("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE')",[user,name]),false)
    }
  }
  await role('anon')
  await rejects(() => scalar('SELECT public.get_my_match_captain_results()'), /permission denied/)
  await role()
  // A migrated draft may still publish with no assignments, even from a legacy caller.
  await db.exec('BEGIN')
  equal((await publish(0)).published, true)
  equal(await mine(ids[0]), [])
  await role()
  await db.exec('ROLLBACK')

  const duo = board.results.find((row) => row.member_b_id)
  const multi = board.results.find((row) => !row.member_b_id)
  const [a,b] = membersOf(duo)
  const [c,d] = membersOf(multi)
  const assignments = [assign(duo,a),assign(multi,c)]
  const token = await proof(0)
  const req = params(board, { layout: asLayout(assignments) })
  await persist(req)
  equal((await persist(req)).already_applied, true, 'retry cannot create an extra revision')
  board = await get()
  assert.notEqual(board.base_revision, original.base_revision)
  equal(board.captain_versions[duo.id], 1)
  equal(board.layout.captains.map((item) => item.captainId).sort(), [a,c].sort())
  equal(await mine(a), [], 'a saved draft is invisible to its future captain')
  await rejects(() => publish(0,token), /PREFLIGHT_STALE/, 'captain-only change invalidates a prepared proof')
  for (const invalid of [null, {}, [assign(duo,ids[9])], [assign(duo,a),assign(duo,b)], [{memberIds:[a,a],captainId:a}], [{memberIds:[a,ids[9]],captainId:a}]]) {
    await rejects(() => persist(params(board,{layout:asLayout(invalid)})), /CAPTAIN_INVALID/)
  }
  equal((await get()).base_revision, board.base_revision, 'invalid saves rolled back')
  await persist(params(board))
  board = await get()
  equal(board.captain_versions[duo.id],1,'old clients preserve existing assignments')

  await role()
  await db.exec('BEGIN')
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',true)")
  await db.query("UPDATE public.match_round_submissions SET import_metadata=jsonb_build_object('source','temp','normalized_name','离线导入成员') WHERE round_id=$1 AND member_id=$2",[round,a])
  await db.query("UPDATE public.members SET user_id=NULL,account_status='unbound',record_source='import',member_number=$2 WHERE id=$1",[a,'IMP-'+round.slice(0,8)+'-001'])
  const withUnboundMember = await get()
  await persist(params(withUnboundMember))
  assert.ok((await get()).layout.captains.some(item=>item.captainId===a), 'legacy save does not require captains to be bound before publication')
  const unassigned = await get()
  await persist(params(unassigned, {layout:asLayout([])}))
  await persist(params(await get(), {layout:asLayout(assignments)}))
  assert.ok((await get()).layout.captains.some(item=>item.captainId===a), 'an unbound group member can explicitly be chosen in the draft')
  await role()
  await db.exec('ROLLBACK')
  await db.exec('BEGIN')
  const engine = prepareMatchingRunInput(board.capture).engineInput
  const replacement = buildManualAdjustment(engine,[a,b])
  await persist(params(board,{keep:board.results.filter(r=>r.id!==duo.id).map(r=>r.id),rows:replacement}))
  const retimed = await get()
  assert.ok(retimed.results.every(r=>r.id!==duo.id))
  assert.ok(retimed.layout.captains.some(item=>item.captainId===a), 'same team survives a changed result ID')
  const newPair = retimed.results.find(r=>r.member_b_id && membersOf(r).includes(a))
  await persist(params(retimed, { keep:retimed.results.filter(r=>r.id!==newPair.id).map(r=>r.id),unmatched:[a,b,...ids.slice(8,10)] }))
  const split = await get()
  assert.ok(split.layout.captains.every(item=>item.captainId!==a), 'dissolved group has no captain')
  await persist(params(split, {rows:replacement}))
  assert.ok((await get()).layout.captains.every(item=>item.captainId!==a), 'later matching never resurrects a previous assignment')
  await role()
  await db.exec('ROLLBACK')

  equal((await publish(0)).published,true)
  equal(await mine(a),[{result_id:duo.id,publication_version:1}]); equal(await mine(b),[])
  equal(await mine(c),[{result_id:multi.id,publication_version:1}]); equal(await mine(d),[]); equal(await mine(ids[10]),[])
  const before = await noticeState()
  await player(ids.indexOf(b))
  await rejects(() => setCaptain(duo.id,1,1,b),/ADMIN_REQUIRED/)
  await adminRole()
  await rejects(() => setCaptain(duo.id,1,1,ids[9]),/MEMBER_INVALID/)
  await rejects(() => setCaptain(duo.id,1,1,b,randomUUID()),/PUBLICATION_STALE/)
  await rejects(() => setCaptain(duo.id,2,1,b),/PUBLICATION_STALE/)
  const change = await setCaptain(duo.id,1,1,b)
  equal(change, {result_id:duo.id,publication_version:1,captain_member_id:b,captain_version:2})
  await rejects(() => setCaptain(duo.id,1,1,null),/CAPTAIN_STALE/)
  equal((await setCaptain(duo.id,1,2,b)).captain_version,2,'identical current state is a no-op')
  equal(await mine(a),[]); equal(await mine(b),[{result_id:duo.id,publication_version:1}])
  await adminRole()
  equal((await setCaptain(duo.id,1,2,null)).captain_version,3)
  equal(await mine(b),[])
  await adminRole()
  await rejects(() => setCaptain(duo.id,1,0,a),/CAPTAIN_STALE/)
  equal((await setCaptain(duo.id,1,3,a)).captain_version,4)
  equal(await noticeState(), before,'changing captain never creates or edits a notification')
  equal(await scalar('SELECT count(*)::int FROM matching_board.captain_changes WHERE result_id=$1 AND publication_version=1',[duo.id]),3)
  await role()
  await db.exec('BEGIN')
  await db.query('UPDATE public.members SET anonymized_at=now() WHERE id=$1',[a])
  equal(await scalar('SELECT captain_member_id FROM matching_board.result_captains WHERE result_id=$1',[duo.id]),null)
  equal(await scalar('SELECT count(*)::int FROM matching_board.captain_changes WHERE $1 IN(previous_member_id,next_member_id)',[a]),0)
  await db.exec('ROLLBACK')
  await adminRole()
  await scalar("SELECT public.admin_unpublish_match_session($1,1,'隔离撤回队长验证')",[session])
  equal(await mine(a),[]); equal(await mine(c),[])
  await adminRole()
  await rejects(() => setCaptain(duo.id,1,4,b),/PUBLICATION_STALE/)
  board = await get()
  await persist(params(board,{layout:asLayout([assign(duo,b)])}))
  equal((await publish(1)).publication_version,2)
  equal(await mine(a),[]); equal(await mine(b),[{result_id:duo.id,publication_version:2}]); equal(await mine(c),[])
  await player(ids.indexOf(b))
  await scalar("SELECT public.request_my_match_cancellation($1,'队长测试取消',2)",[duo.id])
  await role()
  const requested = await scalar('SELECT cancellation_requested_at::text FROM public.match_results WHERE id=$1',[duo.id])
  await adminRole()
  await scalar("SELECT public.admin_approve_matching_cancellation($1,2,$2,'隔离批准本组取消')",[duo.id,requested])
  equal(await mine(b),[])
  await adminRole()
  await rejects(() => setCaptain(duo.id,2,5,a),/PUBLICATION_STALE/)
  console.log('Matching captains passed: draft compatibility, membership, saved versions, privacy, publication, corrections, cancellation, withdrawal and audit.')
} finally {
  await db.close()
  rmSync(temporary, {recursive:true,force:true})
}
