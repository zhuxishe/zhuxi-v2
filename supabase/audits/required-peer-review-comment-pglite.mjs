// Isolated actual PostgreSQL migrations; no production calls. These tests reuse
// the established fixture and never claim single-connection PGlite is a real
// two-connection concurrency test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const root = fileURLToPath(new URL('../../', import.meta.url))
const prior = readFileSync(root+'supabase/audits/registration-review-gate-pglite.mjs','utf8')
const marker='  // Existing historical, clean draft, and previously-used draft scope.'
assert.ok(prior.includes(marker))
const setup=prior.slice(0,prior.indexOf(marker)).replace(/^import .*$/gm,'')
  .replace(/^const \{ PGlite \} = .*$/m,'').replace(/^const root = .*$/m,'const root = auditRoot')
const tests=String.raw`
  await db.exec("ALTER TABLE public.admin_users ADD COLUMN name text; ALTER TABLE public.members ADD COLUMN member_number text; ALTER TABLE private.member_profile_metrics ADD COLUMN compatibility_status text DEFAULT 'published',ADD COLUMN score_source text DEFAULT 'initial',ADD COLUMN internal_note text DEFAULT '初始分',ADD COLUMN published_at timestamptz DEFAULT now(),ADD COLUMN updated_at timestamptz DEFAULT now(),ADD COLUMN published_by uuid,ADD COLUMN updated_by uuid; CREATE TABLE public.pair_relationships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),member_a_id uuid,member_b_id uuid,status text,notes text)")
  await query("UPDATE public.admin_users SET name='管理员测试姓名' WHERE user_id=$1",[user(11)])
  await createRound(1,{status:'open'});await signup(1,1);await signup(1,2);await peerSetup(1)
  await createRound(2,{purpose:'matching',status:'matched',config:{},name:'竹溪社11月匹配活动'})
  await signup(2,8);await signup(2,9);await publishMatch(2,[8,9])
  await createRound(3,{status:'draft'})
  await db.exec(read('supabase/migrations/20261105095725_registration_review_gate.sql'))
  await db.exec(read('supabase/migrations/20261117090302_unified_activity_peer_scores.sql'))
  await db.exec(read('supabase/migrations/20261118094142_admin_peer_score_directory.sql'))
  await createRound(4,{config:eventConfig(120)});await signup(4,1);await signup(4,2)
  await createRound(5,{status:'draft'})
  const legacy=await review(1,2,1,4)
  const original=await review(1,2,4,4.5)
  await query("INSERT INTO public.pair_relationships(member_a_id,member_b_id,status,notes) VALUES($1,$2,'blacklist','原有关系必须保留')",[member(8),member(9)])
  await db.exec(read('supabase/migrations/20261123103221_unified_peer_confirmation_and_requests.sql'))
  const context=(m,n)=>call(m,'player_get_round_peer_reviews',[round(n),'',1,24])
  const v2=(m,target,n,value,{confirmed=true,comment='',version=0,category=null,details=null,reportVersion=0,id=null}={})=>
    call(m,'player_submit_round_peer_feedback_v2',[round(n),member(target),value,comment,version,category,details,reportVersion,id,confirmed])
  // Existing v2 activity, an existing v2 draft and an existing short review.
  await createRound(20,{config:eventConfig()});for(const m of [1,2,3]) await signup(20,m)
  await createRound(21,{status:'draft',config:eventConfig(120)})
  const old=await v2(1,2,20,4)
  const snapshot=async()=>({versions:await query('SELECT round_id,review_system,automatic_window FROM private.round_review_versions ORDER BY round_id'),
    settings:await query('SELECT * FROM private.round_peer_review_settings ORDER BY round_id'),
    reviews:await query('SELECT * FROM private.round_peer_reviews ORDER BY id'),reports:await query('SELECT * FROM private.round_peer_reports ORDER BY id')})
  const before=await snapshot()
  await db.exec(read('supabase/migrations/20261216120000_required_peer_review_comment.sql'))
  const nineteen='一二三四五六七八九十一二三四五六七八九',twenty=nineteen+'十'
  const minimum=async n=>(await context(1,n)).settings.comment_min_length

  await ok('migration rewrites no version, setting, review or report',async()=>assert.deepEqual(await snapshot(),before))
  await ok('every existing activity and draft stays optional',async()=>{
    assert.equal((await query('SELECT count(*)::int n FROM private.round_review_versions WHERE comment_min_length<>0'))[0].n,0)
    for(const n of [1,4,20]) assert.equal(await minimum(n),0)
  })
  await ok('existing v2 activity still saves and edits without a comment',async()=>{
    assert.equal((await v2(1,2,20,4.5,{version:old.review.version})).review.comment,'')
    assert.equal((await v2(2,1,20,4,{comment:'短评'})).review.comment,'短评')
  })
  await query("UPDATE public.match_rounds SET status='open',round_name='开放旧草稿' WHERE id=$1",[round(21)])
  await ok('opening an old draft does not turn the requirement on',async()=>
    assert.equal((await query('SELECT comment_min_length n FROM private.round_review_versions WHERE round_id=$1',[round(21)]))[0].n,0))

  await createRound(22,{config:eventConfig()});for(const m of [1,2,3]) await signup(22,m)
  await ok('new registration activity exposes the requirement without changing its policy name',async()=>{
    const ctx=await context(1,22);assert.equal(ctx.settings.comment_min_length,20);assert.equal(ctx.review_policy,'unified_v2')
    assert.equal((await call(11,'admin_get_round_peer_reviews',[round(22)])).settings.comment_min_length,20)
  })
  await no('requirement cannot be switched off later',()=>query('UPDATE private.round_review_versions SET comment_min_length=0 WHERE round_id=$1',[round(22)]),'PEER_POLICY_IMMUTABLE')
  await ok('registration gate tells the player which activity needs a comment',async()=>{
    const gate=await call(1,'player_get_registration_review_gate',[round(21)])
    assert.equal(gate.blockers.find(b=>b.round_id===round(22)).comment_min_length,20)
    for(const b of gate.blockers.filter(b=>b.round_id!==round(22))) assert.equal(b.comment_min_length,0)
  })
  await no('empty comment is rejected',()=>v2(1,2,22,4),'PEER_COMMENT_TOO_SHORT')
  await no('null comment is rejected',()=>v2(1,2,22,4,{comment:null}),'PEER_COMMENT_TOO_SHORT')
  await no('19 characters are rejected',()=>v2(1,2,22,4,{comment:nineteen}),'PEER_COMMENT_TOO_SHORT')
  for(const [label,blank] of [['spaces',' '.repeat(30)],['full-width spaces','　'.repeat(30)],['line breaks','\n'.repeat(30)]])
    await no('only '+label+' are rejected',()=>v2(1,2,22,4,{comment:blank}),'PEER_COMMENT_TOO_SHORT')
  await no('outer whitespace does not count',()=>v2(1,2,22,4,{comment:'\n　 '+nineteen+' 　\n'}),'PEER_COMMENT_TOO_SHORT')
  await no('old direct writer cannot bypass the length check',()=>review(1,2,22,4),'PEER_COMMENT_TOO_SHORT')
  await no('a short comment rolls back the report submitted with it',()=>v2(1,2,22,2,{comment:'太短',category:'other',details:'这里是足够详细的实际情况说明'}),'PEER_COMMENT_TOO_SHORT')
  await ok('rejected submissions leave nothing behind and the debt stays pending',async()=>{
    const ctx=await context(1,22);assert.equal(ctx.reviews.length,0);assert.equal(ctx.reports.length,0);assert.equal(await state(22,1),'pending')
    assert.equal((await query('SELECT count(*)::int n FROM private.unified_peer_feedback_context'))[0].n,0)
  })
  await ok('report-only submission still needs no comment',async()=>
    assert.ok((await v2(3,2,22,null,{confirmed:false,category:'other',details:'这里是足够详细的实际情况说明'})).report.id))
  const saved=await v2(1,2,22,4,{comment:twenty})
  await ok('exactly 20 characters are accepted and complete the debt',async()=>{
    assert.equal(saved.review.comment,twenty);assert.equal(await state(22,1),'completed')
  })
  await no('an edit cannot shorten the comment',()=>v2(1,2,22,5,{version:saved.review.version,comment:'改短'}),'PEER_COMMENT_TOO_SHORT')
  await ok('a compliant edit is accepted',async()=>assert.equal((await v2(1,2,22,5,{version:saved.review.version,comment:twenty+'！'})).review.score,5))
  await ok('emoji count as code points like the web page',async()=>assert.equal((await v2(2,1,22,5,{comment:'😀'.repeat(20)})).review.score,5))
  await no('500 character limit is unchanged',()=>v2(2,3,22,5,{comment:'好'.repeat(501)}),'PEER_COMMENT_INVALID')

  await createRound(23,{purpose:'matching',status:'open',config:{},start:new Date(Date.now()+86400000).toISOString().slice(0,10),end:new Date(Date.now()+3*86400000).toISOString().slice(0,10)})
  for(const m of [5,6,7]) await signup(23,m)
  await publishMatch(23,[5,6,7])
  await no('new matching activity has the same requirement',()=>v2(5,6,23,4,{comment:nineteen}),'PEER_COMMENT_TOO_SHORT')
  await ok('new matching activity accepts 20 characters',async()=>assert.equal((await v2(5,6,23,4,{comment:twenty})).review.score,4))

  await createRound(24,{config:eventConfig()});for(const m of [5,6]) await signup(24,m)
  await query("UPDATE private.round_peer_review_settings SET closes_at=now()-interval '1 hour' WHERE round_id=$1",[round(24)])
  await no('late submission also needs the comment',()=>v2(5,6,24,4),'PEER_COMMENT_TOO_SHORT')
  await ok('rejected late attempt does not use up the one chance',async()=>assert.equal((await v2(5,6,24,4,{comment:twenty})).review.score,4))
  await no('player cannot call the internal rule helper',()=>as(1,()=>query('SELECT unified_peer_review.comment_min_length($1)',[round(22)])),'permission denied')
  console.log('PASS '+passed+' required comment checks')
} finally { await db.close() }
`
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
try {await new AsyncFunction('assert','PGlite','readFileSync','fileURLToPath','auditRoot',setup+tests)(assert,PGlite,readFileSync,fileURLToPath,root)}
catch(error){console.error({message:error.message,where:error.where,query:error.query,stack:error.stack?.split('\n').slice(-4).join('\n')});process.exitCode=1}
