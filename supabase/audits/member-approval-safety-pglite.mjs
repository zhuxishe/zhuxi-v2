// Run with PGLITE_MODULE=/absolute/path/to/pglite/dist/index.js node supabase/audits/member-approval-safety-pglite.mjs
// Real SQL functions, synthetic members and independent transactions in one in-memory PostgreSQL instance.
import assert from "node:assert/strict"
import { createMemberApprovalFixture } from "./member-approval-fixture.mjs"

const { db, read, fixture, asUser, check, rejects, member, user, setIgnored, ignoredAt, updatedAt, approve } = await createMemberApprovalFixture()
const reason = "人工核验审批更正"
const rpc = async (actor, sql, args) => (await asUser(actor, () => db.query("SELECT " + sql + " AS result", args))).rows[0].result
const decide = (actor, n, next, version, prior = "pending", ignored = null) =>
  rpc(actor, "public.admin_decide_member_application($1,$2,$3,$4,$5,$6)", [member(n), next, reason, version, prior, ignored])
const edit = (actor,n,patch,section="application") => rpc(actor,
  "public.admin_update_member_section($1,$2,$3::jsonb,$4,NULL)", [member(n), section, JSON.stringify(patch),reason])
const preview = (actor,n,eventId) => rpc(actor, "public.admin_preview_member_restore($1,$2)", [member(n),eventId])
const restore = (actor,n,eventId,version,confirm = true) => rpc(actor,
  "public.admin_restore_member_section_checked($1,$2,$3,$4,$5,$6)",
  [member(n),eventId,reason,version.updated_at,version.token,confirm])
const state = async n => (await db.query("SELECT status, interview_date::text AS day, interviewer FROM public.members WHERE id=$1",[member(n)])).rows[0]
const counts = async () => (await db.query(`SELECT (SELECT count(*) FROM private.member_profile_audit_log) audits,
  (SELECT count(*) FROM public.member_application_ignores) markers,(SELECT count(*) FROM private.fixture_member_writes) edits`)).rows[0]

try {
  for (let n = 1; n <= 11; n++) await fixture(n)
  await fixture(12, { source: "legacy", scope: "historical" })
  await fixture(13, { stage: "in_progress", step: 3 })
  await setIgnored(900, 1, true, reason, await updatedAt(1))
  await setIgnored(900, 2, true, reason, await updatedAt(2))
  await edit(901, 2, { status: "rejected" }) // legacy marker predating the migration
  await db.exec(read("supabase/migrations/20261219122000_member_interview_metadata.sql"))
  const before = await counts()
  await db.exec(read("supabase/migrations/20261219123000_member_approval_safety.sql"))
  await check("installation does not edit member or queue data", async () => {
    assert.deepEqual(await counts(), before)
    assert.ok(await ignoredAt(2))
  })
  await check("protected writers, old entry points, ordinary members and unauthenticated roles", async () => {
    for (const role of ["anon","authenticated","service_role"]) {
      for (const fn of ["member_approval.admin_update_member_section(uuid,text,jsonb,text,timestamptz)",
        "public.admin_restore_member_event(bigint,text)"]) {
        assert.equal((await db.query("SELECT has_function_privilege($1,$2,'EXECUTE') ok", [role,fn])).rows[0].ok,false)
      }
    }
    await rejects(async () => decide(3,3,"rejected",await updatedAt(3)),/ADMIN_REQUIRED|42501/)
    await rejects(() => edit(901,3,{status:"approved"}),/VERSION_REQUIRED/)
    await rejects(() => edit(900,3,{member_number:"ZXS_111"},"account"),/SUPER_ADMIN_REQUIRED/)
    await rejects(async () => decide(900,12,"rejected",await updatedAt(12)),/UNAVAILABLE/)
    await rejects(async () => decide(900,13,"approved",await updatedAt(13)),/SUBMISSION_REQUIRED/)
  })
  await check("single decision honors the exact displayed ignore marker and prior state", async () => {
    const version=await updatedAt(1), token=await ignoredAt(1)
    await rejects(() => decide(900,1,"approved",version),/VERSION_CONFLICT/)
    await rejects(() => decide(900,1,"approved",version,"rejected",token),/VERSION_CONFLICT/)
    await setIgnored(900,1,false,reason,null,token)
    await setIgnored(901,1,true,reason,version)
    await rejects(() => decide(900,1,"rejected",version,"pending",token),/VERSION_CONFLICT/)
    const fresh=await ignoredAt(1)
    await decide(900,1,"rejected",version,"pending",fresh)
    assert.equal(await ignoredAt(1),undefined)
    const event=(await db.query(`SELECT after_values,actor_name FROM private.member_profile_audit_log
      WHERE member_id=$1 AND section='application_queue' ORDER BY id DESC LIMIT 1`,[member(1)])).rows[0]
    assert.deepEqual(event.after_values,{ignored:false,auto_closed:true,status:"rejected"})
    assert.equal(event.actor_name,"Fixture administrator")
    await rejects(() => decide(901,1,"approved",version),/VERSION_CONFLICT/)
    await decide(901,1,"pending",await updatedAt(1),"rejected")
    await approve(900,1,reason,await updatedAt(1))
    assert.equal((await state(1)).status,"approved")
  })
  await check("reopening an old rejection releases any dormant ignore without bulk cleanup", async () => {
    await decide(901,2,"pending",await updatedAt(2),"rejected",await ignoredAt(2))
    assert.equal(await ignoredAt(2),undefined)
    assert.equal((await state(2)).status,"pending")
  })
  await check("stale queue approvals fail, unmodified candidates still pass", async () => {
    const old=await updatedAt(3)
    await edit(900,3,{interviewer:"Updated"})
    await rejects(() => approve(900,3,reason,old),/VERSION_CONFLICT/)
    await approve(900,3,reason,await updatedAt(3))
    await setIgnored(900,4,true,reason,await updatedAt(4))
    await rejects(async () => approve(900,4,reason,await updatedAt(4)),/IGNORED/)
    await decide(900,4,"approved",await updatedAt(4),"pending",await ignoredAt(4))
    assert.equal(await ignoredAt(4),undefined)
  })
  await check("status-only correction leaves later interview changes intact", async () => {
    await decide(900,5,"rejected",await updatedAt(5))
    await edit(901,5,{interview_date:"2026-12-01",interviewer:"Later"})
    await decide(900,5,"pending",await updatedAt(5),"rejected")
    assert.deepEqual(await state(5),{status:"pending",day:"2026-12-01",interviewer:"Later"})
  })
  await check("super-admin preview and guarded restore bind current version, member, event and confirmation", async () => {
    const event=(await decide(900,6,"rejected",await updatedAt(6))).event_id
    await rejects(() => preview(900,6,event),/SUPER_ADMIN_REQUIRED/)
    await rejects(() => preview(901,7,event),/NOT_RESTORABLE/)
    const p = await preview(901,6,event)
    assert.deepEqual(p.changes,[{field:"status",current:"rejected",target:"pending"}])
    await rejects(() => restore(900,6,event,p),/SUPER_ADMIN_REQUIRED/)
    await rejects(() => restore(901,6,event,p,false),/CONFIRMATION_REQUIRED/)
    await rejects(() => restore(901,6,event,{...p,token:"wrong"}),/VERSION_CONFLICT/)
    await rejects(() => restore(901,6,event,{...p,updated_at:null}),/VERSION_CONFLICT/)
    await edit(901,6,{interview_date:"2026-12-01",interviewer:"Later"})
    await rejects(() => restore(901,6,event,p),/VERSION_CONFLICT/)
    const fresh = await preview(901,6,event)
    assert.deepEqual(fresh.changes.map(d=>d.field),["interview_date","interviewer","status"])
    const result=await restore(901,6,event,fresh)
    assert.equal(result.restored_from_event_id,event)
    assert.deepEqual(await state(6),{status:"pending",day:null,interviewer:null})
    await rejects(() => restore(901,6,event,fresh),/VERSION_CONFLICT/)
    await setIgnored(900,6,true,reason,await updatedAt(6))
    const reverse=await preview(901,6,result.event_id)
    assert.equal(reverse.ends_ignore,true)
    await restore(901,6,result.event_id,reverse)
    assert.equal(await ignoredAt(6),undefined)
  })
  await check("child-only changes invalidate the preview, no overwrite", async () => {
    await edit(901,7,{student_id_verified:true,photo_verified:true},"verification")
    const event=(await edit(901,7,{student_id_verified:false},"verification")).event_id
    const p=await preview(901,7,event)
    await db.query("UPDATE public.member_verification SET photo_verified=false WHERE member_id=$1",[member(7)])
    await rejects(() => restore(901,7,event,p),/VERSION_CONFLICT/)
    const fresh=await preview(901,7,event)
    await restore(901,7,event,fresh)
    assert.equal((await db.query("SELECT student_id_verified AND photo_verified AS verified FROM public.member_verification WHERE member_id=$1",[member(7)])).rows[0].verified,true)
  })
  await check("evaluation restore retains the authenticated original interviewer, not the restoring admin", async () => {
    const fields = "communication articulation enthusiasm sincerity social_comfort humor emotional_stability boundary_respect team_orientation interest_alignment japanese_ability time_commitment leadership_potential openness responsibility first_impression overall_recommendation"
    await edit(900,11,Object.fromEntries(fields.split(" ").map(key=>[key,3])),"interview_evaluation")
    const ev=await edit(900,11,{interviewer_notes:"test"},"interview_evaluation")
    const p=await preview(901,11,ev.event_id)
    assert.deepEqual(p.changes,[{field:"interviewer_notes",current:"test",target:null}])
    const r=await restore(901,11,ev.event_id,p)
    assert.deepEqual(r.changed_fields,["interviewer_notes"])
    assert.equal(r.data.interviewer_name,"Fixture administrator")
    assert.equal(r.data.interviewer_notes,null)
  })
  await check("inactive accounts, anonymized records and suspended administrators stay excluded", async () => {
    for (const state of ["suspended","closed"]) {
      await db.query("UPDATE public.members SET account_status=$1 WHERE id=$2",[state,member(8)])
      await rejects(async () => decide(900,8,"approved",await updatedAt(8)),/UNAVAILABLE/)
    }
    const event=(await decide(900,9,"rejected",await updatedAt(9))).event_id
    await db.query("UPDATE public.members SET account_status='closed',anonymized_at=now() WHERE id=$1",[member(9)])
    await rejects(() => preview(901,9,event),/NOT_RESTORABLE/)
    await db.query("INSERT INTO public.members(id,user_id,status,account_status) VALUES($1,$2,'approved','suspended')",[member(900),user(900)])
    await rejects(async () => decide(900,10,"rejected",await updatedAt(10)),/ADMIN_REQUIRED|42501/)
  })
} catch (error) {
  console.error(error.message, error.code || "", error.where || "")
  process.exitCode = 1
} finally {
  await db.close()
}
