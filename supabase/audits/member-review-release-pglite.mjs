// End-to-end release ordering in memory. No credentials or external database.
import assert from 'node:assert/strict'
import { createMemberApprovalFixture } from './member-approval-fixture.mjs'

const { db, fixture, member, asUser, read, check, extractFunction, updatedAt, ignoredAt, setIgnored, approve } =
  await createMemberApprovalFixture()
const paths = [
  '20261219121000_member_review_directory.sql',
  '20261219122000_member_interview_metadata.sql',
  '20261219123000_member_approval_safety.sql',
]
const snapshot = async () => (await db.query(`
  SELECT (SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM public.members m) AS members,
    (SELECT jsonb_agg(to_jsonb(i) ORDER BY member_id) FROM public.member_identity i) AS identities,
    (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM private.member_profile_audit_log a) AS history,
    (SELECT jsonb_agg(to_jsonb(i) ORDER BY member_id) FROM public.member_application_ignores i) AS ignored,
    (SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM public.interview_evaluations i) AS evaluations
`)).rows[0]
const directory = async (summary, status = null) => (await asUser(900, () => db.query(
  'SELECT public.admin_list_member_review_directory(p_status=>$1,p_summary=>$2) AS result', [status, summary],
))).rows[0].result

try {
  await db.exec(`
    ALTER TABLE auth.users ADD COLUMN raw_app_meta_data jsonb;
    CREATE TABLE public.legacy_members(id uuid PRIMARY KEY, canonical_member_id uuid, full_name text,
      school text, member_no text, created_at timestamptz);
  `)
  await db.exec(extractFunction(read('supabase/migrations/20261002151147_member_directory_filters.sql'), 'private.member_directory_school_name'))
  await db.exec(extractFunction(read('supabase/migrations/20260829175645_user_member_master_v1.sql'), 'public.admin_list_member_audit'))
  for (let n=1; n<=189; n++) {
    await fixture(n, n<=164 ? { status:'approved', stage:'complete' }
      : n<=166 ? { status:'rejected' }
      : n<=178 ? { stage:'not_started', step:0, identity:false }
      : n<=181 ? { stage:'in_progress', step:1 } : {})
    if (n > 181) await setIgnored(900, n, true, '已核实暂缓处理', await updatedAt(n))
  }
  const original = await snapshot()
  for (const path of paths) await check(path + ' preserves all prior data', async () => {
    await db.exec(read('supabase/migrations/' + path))
    assert.deepEqual(await snapshot(), original)
  })
  await check('postflight verifies public grants, restore protection and both triggers', async () => {
    const report = (await db.query(read('supabase/audits/member-review-phase1-postflight.sql'))).rows[0]
    for (const key of ['public_rpc_ok','old_writes_guarded','ignore_guard','interview_guard']) assert.equal(report[key],true,key)
  })
  const baseline = { total:189, approved:164, rejected:2, pending:0, ignored:8, inactive:0, unsubmitted:15 }
  await check('summary and all filtered lists reconcile including 0 actionable applications', async () => {
    assert.deepEqual(await directory(true), baseline)
    for (const [status, n] of Object.entries(baseline)) {
      assert.equal((await directory(false, status === 'total' ? null : status)).total, n)
    }
    assert.equal((await directory(false, 'not_started')).total, 12)
    assert.equal((await directory(false, 'in_progress')).total, 3)
  })
  const decide = async (n, from, to) => {
    const values = [member(n),to,'虚构申请处理',await updatedAt(n),from,await ignoredAt(n) ?? null]
    return asUser(901, () => db.query('SELECT public.admin_decide_member_application($1,$2,$3,$4,$5,$6)',values))
  }
  await check('ignore → reject → reopen → approve reconciles review feed, marker, counts and queue', async () => {
    await decide(182, 'pending', 'rejected')
    assert.deepEqual(await directory(true), {...baseline, rejected:3, ignored:7})
    await decide(182, 'rejected', 'pending')
    const pending = await directory(false, 'pending')
    assert.deepEqual(pending.items.map(x=>x.member_id),[member(182)])
    await approve(900,182,'人工复核通过',await updatedAt(182))
    assert.deepEqual(await directory(true), {...baseline, approved:165, ignored:7})
    const {items}= (await asUser(900,()=>db.query('SELECT public.admin_list_member_audit($1) AS result',[member(182)]))).rows[0].result
    assert.deepEqual(items.filter(e=>e.section==='application').map(e=>e.after_values.status),['approved','pending','rejected'])
    assert.deepEqual(items.filter(e=>e.section==='application_queue').map(e=>e.after_values.ignored),[false,true])
    assert.equal(items.find(e=>e.section==='application_queue').after_values.auto_closed,true)
    assert.equal(items.some(e=>e.actor_user_id),false)
  })
} finally {
  await db.close()
}
