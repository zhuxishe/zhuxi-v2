import assert from 'node:assert/strict'

export async function checkPrivacy({ db, call, query, as, member, own, community, recent }) {
  for (const role of ['anon', 'service_role']) {
    await assert.rejects(call(null, 'get_my_participated_activities', [], role), /permission denied/)
  }
  await assert.rejects(recent(null), /Approved player access/)
  await assert.rejects(call(10, 'get_my_participated_activities', [member(1)]), /does not exist/)
  for (const actor of [1, 10]) {
    await assert.rejects(as(actor, () => query('SELECT * FROM unified_peer_review.participated_rounds($1)', [member(2)])),
      /permission denied/)
  }
  const profile = (await own(7)).community_profile_id
  await as(7, async () => {
    await db.exec('SET TRANSACTION READ ONLY')
    const [row] = await query('SELECT public.get_my_participated_activities() recent, public.get_my_profile_summary() me')
    assert.equal(row.me.activity_count, 2)
    assert.equal(row.recent.length, 2)
    for (const event of row.recent) assert.deepEqual(Object.keys(event).sort(), ['activity_date', 'id', 'title'])
  })
  for (const [actor, target] of [[1, profile], [7, (await own(1)).community_profile_id]]) {
    await query('INSERT INTO public.community_blocks VALUES($1,$2)', [member(actor), target])
    assert.equal(await community(1, profile), null)
    await query('DELETE FROM public.community_blocks')
  }
  await query("INSERT INTO public.community_sanctions(member_id,sanction_type) VALUES($1,'permanent_ban')", [member(1)])
  await assert.rejects(community(1, profile), /community membership/i)
  await query('DELETE FROM public.community_sanctions')
  await query("UPDATE public.members SET account_status='closed' WHERE id=$1", [member(7)])
  await assert.rejects(recent(7), /Approved player access/)
  await assert.rejects(own(7), /Approved player access/)
  assert.equal(await community(1, profile), null)
  await query("UPDATE public.members SET account_status='active' WHERE id=$1", [member(7)])
  console.log('PASS read-only player access, no target parameter, private helpers, community blocks and account restrictions')
}

export async function checkLongHistory({ createRound, signup, recent, check, round }) {
  const player = 9
  const day = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)
  for (let i = 0; i < 50; i++) {
    await createRound(100 + i, { start: day(10 + i), end: day(10 + i) })
    await signup(100 + i, player)
  }
  await check(player, 53, 'locked')
  const ids = (await recent(player)).map(row => row.id)
  assert.deepEqual(ids, [round(3), round(2), round(1), ...Array.from({ length: 47 }, (_, i) => round(100 + i))])
  console.log('PASS full counter of 53 and newest 50 entries in descending date order')
}
