// Run only in the in-memory database created by the shared approval fixture.
import assert from 'node:assert/strict'
import { createMemberApprovalFixture } from './member-approval-fixture.mjs'

const { db, fixture, asUser, member, updatedAt, read, check, rejects } = await createMemberApprovalFixture()
const evaluation = {
  communication: 3, articulation: 3, enthusiasm: 3, sincerity: 3,
  social_comfort: 3, humor: 3, emotional_stability: 3, boundary_respect: 3,
  team_orientation: 3, interest_alignment: 3, japanese_ability: 3,
  time_commitment: 3, leadership_potential: 3, openness: 3,
  responsibility: 3, first_impression: 3, overall_recommendation: 4,
  risk_level: 'low', risk_notes: '', interviewer_notes: '评估记录',
}
const reason = '合成数据面试记录'
const legacy = (actor, section, patch) => asUser(actor, () => db.query(
  'SELECT public.admin_update_member_section($1,$2,$3::jsonb,$4,null)',
  [member(1), section, JSON.stringify(patch), reason],
))
const save = (actor, version, change, payload = evaluation, role) => asUser(actor, () => db.query(
  'SELECT public.admin_save_member_interview($1,$2::jsonb,$3,$4::timestamptz' +
  (change === undefined ? '' : ',$5::jsonb') + ') AS saved',
  [member(1), JSON.stringify(payload), reason, version, ...(change === undefined ? [] : [JSON.stringify(change)])],
), role)
const state = async () => (await db.query(`
  SELECT m.interview_date::text AS day, m.interviewer, m.attractiveness_score, m.updated_at::text AS version,
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.interviewer_id) FROM public.interview_evaluations e WHERE e.member_id=m.id) AS evals,
    (SELECT count(*)::int FROM private.member_profile_audit_log a WHERE a.member_id=m.id) AS audits
  FROM public.members m WHERE m.id=$1`, [member(1)])).rows[0]

try {
  await fixture(1)
  await legacy(900, 'interview_evaluation', evaluation)
  await legacy(900, 'application', { interview_date: '2026-01-02', interviewer: '原负责人' })
  await db.query('UPDATE public.members SET attractiveness_score=5 WHERE id=$1', [member(1)])
  const original = await state()
  await check('migration leaves saved evaluations, canonical metadata and audit untouched', async () => {
    await db.exec(read('supabase/migrations/20261219122000_member_interview_metadata.sql'))
    assert.deepEqual(await state(), original)
  })
  await check('older clients and additional interviewers preserve the actual date and owner', async () => {
    await legacy(901, 'interview_evaluation', { ...evaluation, communication: 4 })
    const row = await state()
    assert.equal(row.day, original.day)
    assert.equal(row.interviewer, original.interviewer)
    assert.equal(row.attractiveness_score, 5)
    assert.deepEqual(row.evals[0], original.evals[0])
    assert.equal(row.evals[1].interviewer_name, 'Fixture super administrator')
  })
  // Check integration with the later, versioned approval writer.
  await db.exec(read('supabase/migrations/20261219123000_member_approval_safety.sql'))
  await check('omitted date leaves metadata unchanged; explicit date is independently audited', async () => {
    const before = await state()
    const result = await save(901, before.version, undefined, { ...evaluation, communication: 5 })
    const row = await state()
    assert.equal(row.day, original.day)
    assert.equal(row.interviewer, original.interviewer)
    assert.equal(row.evals[1].communication, 5)
    assert.equal(row.audits, before.audits + 1)
    const next = await save(901, result.rows[0].saved.updated_at, { interview_date: '2026-02-01' })
    const changed = await state()
    assert.equal(changed.day, '2026-02-01')
    assert.equal(changed.interviewer, original.interviewer)
    assert.equal(changed.attractiveness_score, 5)
    assert.equal(changed.audits, row.audits + 2)
    await save(901, next.rows[0].saved.updated_at, { interview_date: null })
    assert.equal((await state()).day, null)
  })
  await check('second write failure rolls back evaluation, version and audit', async () => {
    const before = await state()
    await rejects(() => save(900, before.version, { interview_date: '2026-02-31' }, {
      ...evaluation, interviewer_notes: '必须回滚',
    }), /PAYLOAD_INVALID|22008|date|out of range/i)
    assert.deepEqual(await state(), before)
  })
  await check('stale versions, non-admins and unrelated fields fail closed', async () => {
    const before = await state()
    const version = await updatedAt(1)
    for (const actor of [null, 1]) await rejects(() => save(actor, version), /42501|ADMIN_REQUIRED/)
    for (const role of ['anon', 'service_role']) await rejects(
      () => save(null, version, undefined, evaluation, role), /42501|permission denied/i,
    )
    for (const token of [null, original.version]) await rejects(() => save(900, token), /VERSION_CONFLICT/)
    await rejects(() => save(900, version, { interviewer: '不可覆盖' }), /PAYLOAD_INVALID/)
    await rejects(() => save(900, version, { status: 'approved' }), /PAYLOAD_INVALID/)
    await rejects(() => save(900, version, {}, { ...evaluation, attractiveness_score: 1 }), /PAYLOAD_INVALID/)
    assert.deepEqual(await state(), before)
  })
} finally {
  await db.close()
}
