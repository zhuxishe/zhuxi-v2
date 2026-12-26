// Uses the isolated registration fixture's publication records and real roster,
// cancellation and satisfaction RPCs. The SQL under test only reads these rows.
import assert from 'node:assert/strict'

export async function seedParticipation({ createRound, signup, publishMatch, query, call, member, round }) {
  const [{ today }] = await query("SELECT (now() AT TIME ZONE 'Asia/Tokyo')::date::text AS today")
  const day = offset => new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10)
  const event = async (n, ids, options = {}) => {
    await createRound(n, { start: day(-5), end: day(-2), ...options })
    for (const m of ids) await signup(n, m)
  }
  const matching = async (n, registered, published, end = day(-2)) => {
    await event(n, registered, { purpose: 'matching', config: {}, end })
    await publishMatch(n, published)
  }
  const roster = (n, m, included) => call(11, 'admin_set_round_peer_review_participant',
    [round(n), member(m), included, '参与场次名单核验'])
  const cancel = async (n, m) => {
    const [row] = await query('SELECT updated_at FROM public.match_round_submissions WHERE round_id=$1 AND member_id=$2',
      [round(n), member(m)])
    await call(m, 'manage_my_registration', [round(n), 'cancel', row.updated_at, 0, {}])
  }

  // Even a valid historical rating need not imply participation. A repeated
  // removal or cancellation must not count a still-existing roster entry.
  await cancel(1, 3)
  await roster(2, 3, false)
  await roster(3, 3, false)
  await roster(2, 7, false)
  await event(4, [14])
  const version = (await call(11, 'admin_get_round_peer_reviews', [round(4)])).settings.version
  await call(11, 'admin_confirm_round_peer_review_roster', [round(4), [13, 14].map(member), version, '手工确认参与人员'])
  const [manual] = await query(`SELECT p.source,s.cancelled_at FROM private.round_peer_review_participants p
    JOIN public.match_round_submissions s ON s.round_id=p.round_id AND s.member_id=p.member_id
    WHERE p.round_id=$1 AND p.member_id=$2`, [round(4), member(13)])
  assert.deepEqual(manual, { source: 'manual', cancelled_at: null })

  // The supplied end timestamp takes precedence over the calendar dates.
  await event(5, [14], { config: { eventStart: new Date(Date.now() - 3600000).toISOString(),
    eventEnd: new Date(Date.now() + 3600000).toISOString(), location: { zh: '测试场地' }, questions: [] } })
  await event(6, [14], { status: 'draft' })
  await event(7, [14])
  await query('UPDATE public.match_rounds SET is_test=true WHERE id=$1', [round(7)])
  await event(8, [14])
  const [{config_revision}] = await query('SELECT config_revision FROM public.match_rounds WHERE id=$1', [round(8)])
  await call(10, 'admin_delete_match_round', [round(8), '活动8', config_revision])
  await event(9, [14], { status: 'closed', config: {} })
  await event(10, [14], { status: 'closed', config: {}, end: today })

  await matching(11, [1, 2, 4, 6, 14], [2, 6, 14])
  await roster(11, 13, true) // No original matching questionnaire.
  await roster(11, 4, true) // Questionnaire + manual addition still count as one.
  await roster(11, 6, false)
  await matching(12, [1, 14], [1, 14])
  await query('UPDATE matching_publication.publications SET withdrawn_at=now() WHERE round_id=$1', [round(12)])
  await matching(13, [2, 14], [2, 14], today)
  await matching(14, [2, 14], [2, 14], day(1))
  await matching(15, [5, 14], [5, 14])
  await matching(16, [5, 14], [5, 14])
  await event(17, [14])
  await event(18, [14])
  await matching(19, [13, 14], [13, 14])
  await query(`UPDATE public.match_results SET status='cancelled' WHERE session_id IN
    (SELECT id FROM public.match_sessions WHERE round_id=$1)`, [round(19)])
  await event(20, [14])
  await matching(21, [1], [1, 13]) // An automatic roster alone is not a registration.
  // Tie on both sort values and the display name: member ID must still order pages deterministically.
  await query("UPDATE public.member_identity SET full_name='同名成员' WHERE member_id IN ($1,$2)", [member(10),member(11)])
  await cancel(4, 13) // Manual entry cannot override an explicit cancellation.
}

// The fixture models the matching workflow at the publication boundary, not
// by writing directly into a computed score or a test-specific lookup table.
export async function republishGroup({ query, round }, n) {
  const id = round(n)
  await query('UPDATE matching_publication.publications SET withdrawn_at=now() WHERE round_id=$1', [id])
  const [{ id: session }] = await query(`UPDATE public.match_sessions SET publication_version=2
    WHERE round_id=$1 RETURNING id`, [id])
  const [{ id: pub }] = await query(`INSERT INTO matching_publication.publications(session_id,round_id,version,round_name,reason)
    VALUES ($1,$2,2,'更新分组','重新确认成员分组') RETURNING id`, [session, id])
  const [{ id: result }] = await query(`INSERT INTO public.match_results(session_id,member_a_id,member_b_id,status,publication_version)
    SELECT session_id,member_a_id,member_b_id,'confirmed',2 FROM public.match_results WHERE session_id=$1 RETURNING id`, [session])
  await query(`INSERT INTO matching_publication.roster(publication_id,member_id,result_id,outcome)
    SELECT $1,member_id,$2,'matched' FROM matching_publication.active_assignments WHERE round_id=$3`, [pub, result, id])
  await query(`UPDATE matching_publication.active_assignments SET publication_id=$1,result_id=$2 WHERE round_id=$3`, [pub, result, id])
}
