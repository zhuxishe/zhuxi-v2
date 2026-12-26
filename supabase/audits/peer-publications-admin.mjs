import assert from 'node:assert/strict'

export async function checkPublicationAdmin({ call, member, query, as, current, check, refresh, nextBatch, rate, edit }) {
  const get = (actor, ids, role) => call(actor, 'admin_peer_publications', [ids.map(member)], role)
  const set = (actor, n, mode, score, version, reason = '保密原因四个字', note = '内部测试', role) =>
    call(actor, 'admin_set_peer_publication', [member(n), mode, score, reason, note, version], role)
  const list = (filter, actor = 10, page = 1, size = 30) => call(actor, 'admin_list_member_peer_scores',
    ['', page, size, 'score', 'desc', 'all', 'all', filter])
  const before = await current(1)
  const v = before.version
  assert.ok(v > 0)
  assert.deepEqual(before.history, [])
  for (const actor of [1, 11, 12]) {
    const error = actor === 11 ? /PEER_SUPER_ADMIN_REQUIRED/ : /PEER_ADMIN_REQUIRED/
    await assert.rejects(get(actor, [1]), error)
    await assert.rejects(set(actor, 1, 'manual', 4, v), error)
    await assert.rejects(list('manual', actor), error)
  }
  for (const role of ['anon', 'service_role']) {
    await assert.rejects(get(null, [1], role), /permission denied/)
    await assert.rejects(set(null, 1, 'manual', 4, v, '测试权限限制', '', role), /permission denied/)
  }
  for (const name of ['peer_publication_history', 'peer_publication_runs', 'peer_publications']) {
    await assert.rejects(as(10, () => query('SELECT * FROM private.' + name)), /permission denied/)
  }
  for (const [mode, score, reason, note] of [
    ['auto', 3], ['paused', 3], ['manual', null], ['manual', 0.9], ['manual', 5.1], ['manual', 4.25],
    ['manual', 4, '    '], ['manual', 4, '短'], ['manual', 4, '长'.repeat(501)], ['manual', 4, '测试内部备注', '长'.repeat(2001)],
    ['unknown', null], [null, null],
  ]) await assert.rejects(set(10, 1, mode, score, v, reason, note), /PEER_PUBLICATION_INVALID/)
  await assert.rejects(get(10, []), /PEER_PUBLICATION_INVALID/)
  await assert.rejects(get(10, Array(101).fill(1)), /PEER_PUBLICATION_INVALID/)
  await assert.rejects(list('invalid'), /PEER_DIRECTORY_FILTER_INVALID/)
  for (const n of [2, 7]) {
    await assert.rejects(set(10, n, 'manual', 4, 0), /PEER_NOT_PUBLISHED/)
    await assert.rejects(set(10, n, 'paused', null, 0), /PEER_NOT_PUBLISHED/)
  }
  assert.deepEqual(await current(1), before)
  console.log('PASS super-admin boundary, ACLs, validation and eligibility guard')

  const all = await call(10, 'admin_list_member_peer_scores')
  assert.equal(all.total, 14)
  assert.equal((await list('locked')).total, 11)
  assert.equal((await list('accumulating')).total, 2)
  assert.equal((await list('published')).total, 1)
  assert.equal((await list('manual')).total, 0)
  const expected = new Map([[member(1), 3], [member(2), 3], [member(3), 1]])
  for (const item of all.members) assert.equal(item.activity_count, expected.get(item.member_id) ?? 0)
  await set(10, 1, 'manual', 4.2, v)
  await check(1, 'published', 4.2)
  await assert.rejects(set(10, 1, 'manual', 1, v), /PEER_PUBLICATION_CONFLICT/)
  const manual = await current(1)
  assert.equal(manual.version, v + 1)
  assert.equal(manual.auto_score, 2.8)
  assert.equal(manual.manual_score, 4.2)
  assert.equal(manual.history.length, 1)
  const [entry] = manual.history
  assert.equal(entry.actor, '测试管理员')
  assert.ok(Number.isFinite(Date.parse(entry.created_at)))
  assert.deepEqual([entry.before_mode, entry.after_mode, entry.before_score, entry.after_score], ['auto', 'manual', 2.8, 4.2])
  assert.deepEqual([entry.reason, entry.note], ['保密原因四个字', '内部测试'])
  assert.equal('actor_id' in entry, false)
  assert.ok((await get(10, [1, 2])).every(item => item.history.length === 0))
  const directory = await list('manual', 10, 1, 1)
  assert.equal(directory.total, 1)
  assert.equal(directory.members[0].member_id, member(1))
  assert.deepEqual(directory.members[0].publication, { state: 'published', mode: 'manual', score: 4.2 })
  assert.equal(directory.members[0].score, 2.8)
  assert.deepEqual((await list('manual', 10, 2, 1)).members, [])
  console.log('PASS exact one-change audit, stale version refusal and independent directory filters')

  await rate(4, 1, 1, 5, edit.version)
  await nextBatch()
  await check(1, 'published', 4.2)
  const updated = await current(1)
  assert.equal(updated.auto_score, 3.3)
  await assert.rejects(set(10, 1, 'paused', null, manual.version), /PEER_PUBLICATION_CONFLICT/)
  await set(10, 1, 'paused', null, updated.version)
  await check(1, 'accumulating')
  assert.equal((await list('paused')).total, 1)
  assert.equal((await list('published')).total, 0)
  await nextBatch()
  await check(1, 'accumulating')
  await set(10, 1, 'auto', null, (await current(1)).version)
  await check(1, 'published', 3.3)
  assert.equal(await refresh(), 0)
  const recovered = await current(1)
  assert.equal(recovered.manual_score, null)
  assert.deepEqual(recovered.history.map(item => item.after_mode), ['auto', 'paused', 'manual'])
  assert.deepEqual(recovered.history.map(item => item.after_score), [3.3, null, 4.2])
  console.log('PASS manual persistence, pause, automatic resumption and history ordering')
}
