// Isolated actual PostgreSQL migrations; no production calls. Reuses the
// established review fixtures up to the required-comment migration, then adds
// the activity satisfaction migration. Single-connection PGlite is not a real
// two-connection concurrency test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const root = fileURLToPath(new URL('../../', import.meta.url))
const gate = readFileSync(root+'supabase/audits/registration-review-gate-pglite.mjs','utf8')
const marker='  // Existing historical, clean draft, and previously-used draft scope.'
assert.ok(gate.includes(marker))
const setup=gate.slice(0,gate.indexOf(marker)).replace(/^import .*$/gm,'')
  .replace(/^const \{ PGlite \} = .*$/m,'').replace(/^const root = .*$/m,'const root = auditRoot')
const comment = readFileSync(root+'supabase/audits/required-peer-review-comment-pglite.mjs','utf8')
const from=comment.indexOf('const tests=String.raw`')+'const tests=String.raw`'.length
const applied="await db.exec(read('supabase/migrations/20261216120000_required_peer_review_comment.sql'))"
assert.ok(from>0&&comment.includes(applied))
const baseline=comment.slice(from,comment.indexOf(applied)+applied.length)
const tests=String.raw`
  const day=offset=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10)
  const get=(m,n)=>call(m,'player_get_activity_satisfaction',[round(n)])
  const rate=(m,n,stars,{tags=[],note='',version=0}={})=>call(m,'player_save_activity_satisfaction',[round(n),stars,tags,note,version])
  const skip=(m,n,reason,{note='',who=[],version=0}={})=>call(m,'player_declare_activity_not_played',[round(n),reason,note,who.map(member),version])
  const admin=(a,n)=>call(a,'admin_get_activity_satisfaction',[round(n)])
  const decide=(a,n,m,decision,version,reason='已联系双方核实本次情况')=>call(a,'admin_decide_activity_not_played',[round(n),member(m),decision,version,reason])
  const events=async(m,n)=>(await call(m,'player_list_round_peer_review_events')).events.find(e=>e.round_id===round(n))
  const ten='一二三四五六七八九十'
  // A matching activity that ended two days ago is still inside its review window.
  const matching=async(n,people)=>{await createRound(n,{purpose:'matching',status:'open',config:{},start:day(-9),end:day(-2)})
    for(const m of people) await signup(n,m);await publishMatch(n,people)}
  const untouched=await snapshot()
  await db.exec(read('supabase/migrations/20261223120000_activity_satisfaction.sql'))
  await db.exec(read('supabase/migrations/20261223180000_activity_satisfaction_admin_views.sql'))

  await ok('migration rewrites no version, setting, review or report',async()=>assert.deepEqual(await snapshot(),untouched))
  await ok('every existing activity and draft stays without the rating',async()=>{
    assert.equal((await query('SELECT count(*)::int n FROM private.round_review_versions WHERE satisfaction_enabled'))[0].n,0)
    for(const n of [1,4,20]) assert.deepEqual(await get(1,n),{enabled:false})
  })
  await no('an existing activity rejects a rating',()=>rate(1,20,5),'PEER_SATISFACTION_UNAVAILABLE')
  await query("UPDATE public.match_rounds SET status='open',round_name='开放旧草稿' WHERE id=$1",[round(21)])
  await ok('opening an old draft does not turn the rating on',async()=>
    assert.equal((await query('SELECT satisfaction_enabled v FROM private.round_review_versions WHERE round_id=$1',[round(21)]))[0].v,false))

  await createRound(30,{config:eventConfig()});for(const m of [1,2,3]) await signup(30,m)
  await ok('new event shows an empty card to a participant',async()=>{
    const s=await get(1,30)
    assert.deepEqual({enabled:s.enabled,kind:s.kind,can:s.can_submit,skip:s.can_declare_not_played,record:s.record,group:s.group},
      {enabled:true,kind:'event',can:true,skip:false,record:null,group:[]})
  })
  await no('the flag cannot be switched off later',()=>query('UPDATE private.round_review_versions SET satisfaction_enabled=false WHERE round_id=$1',[round(30)]),'PEER_POLICY_IMMUTABLE')
  await ok('a non-participant sees nothing',async()=>assert.deepEqual(await get(5,30),{enabled:false}))
  await no('a non-participant cannot rate',()=>rate(5,30,5),'PEER_SATISFACTION_CLOSED')
  for(const [label,stars] of [['zero',0],['six',6],['missing',null]])
    await no(label+' stars are rejected',()=>rate(1,30,stars),'PEER_SATISFACTION_INVALID')
  await no('a tag from the other activity type is rejected',()=>rate(1,30,5,{tags:['script']}),'PEER_SATISFACTION_INVALID')
  await no('a repeated tag is rejected',()=>rate(1,30,5,{tags:['content','content']}),'PEER_SATISFACTION_INVALID')
  await no('a note over 200 characters is rejected',()=>rate(1,30,5,{note:'好'.repeat(201)}),'PEER_SATISFACTION_INVALID')
  const first=await rate(1,30,4,{tags:['atmosphere'],note:'  流程很顺  '})
  await ok('one tap saves stars, tags and a trimmed note',async()=>
    assert.deepEqual({o:first.record.outcome,s:first.record.stars,t:first.record.tags,n:first.record.note,v:first.record.version},
      {o:'rated',s:4,t:['atmosphere'],n:'流程很顺',v:1}))
  await no('a stale version is rejected',()=>rate(1,30,5),'PEER_VERSION_CONFLICT')
  await ok('an edit replaces the same record',async()=>{
    assert.equal((await rate(1,30,2,{tags:['venue'],version:1})).record.version,2)
    assert.equal((await query('SELECT count(*)::int n FROM private.round_satisfaction WHERE round_id=$1',[round(30)]))[0].n,1)
  })
  await no('an event has no not-played declaration',()=>skip(2,30,'schedule'),'PEER_NOT_ELIGIBLE')
  await ok('rating the activity does not complete the review debt',async()=>assert.equal(await state(30,1),'pending'))
  await rate(2,30,5,{tags:['content','atmosphere'],note:'很好玩'});await rate(3,30,5)
  await ok('staff see totals and anonymous opinions',async()=>{
    const data=await admin(11,30)
    assert.deepEqual({n:data.rated_count,avg:Number(data.average),low:data.low_count,d:data.distribution,p:data.participant_count,names:data.can_view_names},
      {n:3,avg:4,low:1,d:{1:0,2:1,3:0,4:0,5:2},p:3,names:false})
    assert.deepEqual(data.tags.find(t=>t.tag==='atmosphere'),{tag:'atmosphere',praise_count:1,improve_count:0})
    assert.deepEqual(data.tags.find(t=>t.tag==='venue'),{tag:'venue',praise_count:0,improve_count:1})
    assert.equal(data.ratings.length,3)
    for(const r of data.ratings) assert.deepEqual(Object.keys(r).sort(),['note','stars','tags'])
  })
  await ok('only a super administrator sees who gave which stars',async()=>{
    const data=await admin(10,30)
    assert.equal(data.can_view_names,true);assert.ok(data.ratings.every(r=>r.member_id&&r.full_name&&r.updated_at))
  })
  await no('a moderator cannot read the summary',()=>admin(12,30),'PEER_ADMIN_REQUIRED')
  await no('a player cannot read the summary',()=>admin(1,30),'PEER_ADMIN_REQUIRED')
  await query("UPDATE private.round_peer_review_settings SET closes_at=now()-interval '1 hour' WHERE round_id=$1",[round(30)])
  await ok('the card closes together with the peer reviews',async()=>assert.equal((await get(1,30)).can_submit,false))
  await no('a closed window rejects a new rating',()=>rate(3,30,4,{version:1}),'PEER_SATISFACTION_CLOSED')
  await createRound(33,{config:eventConfig()});for(const m of [1,2]) await signup(33,m)
  await query("UPDATE private.round_peer_review_settings SET enabled=false WHERE round_id=$1",[round(33)])
  await no('paused peer reviews pause the rating too',()=>rate(1,33,4),'PEER_SATISFACTION_CLOSED')

  await matching(31,[5,6])
  await ok('new matching activity offers the not-played entry with the partner',async()=>{
    const s=await get(5,31)
    assert.deepEqual({kind:s.kind,can:s.can_submit,skip:s.can_declare_not_played,group:s.group.map(g=>g.member_id)},
      {kind:'matching',can:true,skip:true,group:[member(6)]})
    assert.equal(await state(31,5),'pending')
  })
  await no('an unknown reason is rejected',()=>skip(5,31,'weather'),'PEER_SATISFACTION_INVALID')
  for(const reason of ['other_noshow','self_notice','self_noshow','other'])
    await no(reason+' needs an explanation',()=>skip(5,31,reason,{note:'太短了'}),'PEER_SATISFACTION_NOTE_REQUIRED')
  await no('outer whitespace does not count toward the explanation',()=>skip(5,31,'self_notice',{note:'　 '+ten.slice(0,9)+' \n'}),'PEER_SATISFACTION_NOTE_REQUIRED')
  const one=await skip(5,31,'schedule')
  await ok('scheduling trouble needs no explanation',async()=>
    assert.deepEqual({o:one.record.outcome,r:one.record.reason,named:one.record.named_member_ids,exempt:one.review_exempt},
      {o:'not_played',r:'schedule',named:[],exempt:false}))
  await ok('one side alone keeps the review debt but stops the home reminder',async()=>{
    assert.equal(await state(31,5),'pending');assert.equal((await events(5,31)).not_played,true);assert.equal((await events(6,31)).not_played,false)
    assert.ok((await call(5,'player_get_registration_review_gate',[round(21)])).blockers.some(b=>b.round_id===round(31)))
  })
  const two=await skip(6,31,'other_noshow',{note:ten})
  await ok('a pair names the partner without asking',async()=>assert.deepEqual(two.record.named_member_ids,[member(5)]))
  await ok('both sides declaring lifts the review debt for both',async()=>{
    assert.equal(two.review_exempt,true);assert.equal((await get(5,31)).review_exempt,true)
    assert.equal(await state(31,5),'not_played');assert.equal(await state(31,6),'not_played')
    assert.ok(!(await call(5,'player_get_registration_review_gate',[round(21)])).blockers.some(b=>b.round_id===round(31)))
  })
  await ok('staff see the declarations with names and the automatic exemption',async()=>{
    const data=await admin(11,31)
    assert.equal(data.rated_count,0);assert.equal(data.average,null);assert.equal(data.not_played.length,2)
    const row=data.not_played.find(r=>r.member_id===member(6))
    assert.deepEqual({reason:row.reason,note:row.note,status:row.status,declared:row.group.map(g=>g.declared),named:row.named.length},
      {reason:'other_noshow',note:ten,status:'auto_exempt',declared:[true],named:1})
  })
  await ok('changing to a rating restores the debt for both',async()=>{
    const s=await rate(5,31,3,{tags:['schedule'],version:one.record.version})
    assert.deepEqual({o:s.record.outcome,r:s.record.reason,exempt:s.review_exempt},{o:'rated',r:null,exempt:false})
    assert.equal(await state(31,5),'pending');assert.equal(await state(31,6),'pending')
  })

  await matching(32,[1,2,3])
  await no('a larger group must say who did not come',()=>skip(1,32,'other_noshow',{note:ten}),'PEER_SATISFACTION_MEMBER_REQUIRED')
  await no('naming someone outside the group is rejected',()=>skip(1,32,'other_noshow',{note:ten,who:[5]}),'PEER_SATISFACTION_MEMBER_REQUIRED')
  await no('naming yourself is rejected',()=>skip(1,32,'other_notice',{who:[1]}),'PEER_SATISFACTION_MEMBER_REQUIRED')
  const solo=await skip(1,32,'other_noshow',{note:ten,who:[2]})
  await ok('a named declaration waits for staff',async()=>{
    assert.deepEqual(solo.record.named_member_ids,[member(2)]);assert.equal(await state(32,1),'pending')
    assert.equal((await admin(11,32)).not_played[0].status,'pending')
  })
  await no('a player cannot decide',()=>decide(1,32,1,'exempt',1),'PEER_ADMIN_REQUIRED')
  await no('a decision needs a reason',()=>decide(11,32,1,'exempt',1,'短'),'PEER_REASON_REQUIRED')
  await no('a stale decision is rejected',()=>decide(11,32,1,'exempt',9),'PEER_VERSION_CONFLICT')
  await no('an unknown decision is rejected',()=>decide(11,32,1,'punish',1),'PEER_SATISFACTION_INVALID')
  await no('a rating cannot be decided',()=>decide(11,30,1,'exempt',2),'PEER_SATISFACTION_NOT_FOUND')
  const confirmed=await decide(11,32,1,'exempt',1)
  await ok('staff confirmation lifts the debt for that member only',async()=>{
    assert.equal(confirmed.version,2);assert.equal(await state(32,1),'not_played');assert.equal(await state(32,2),'pending')
    const row=(await admin(11,32)).not_played[0];assert.equal(row.status,'exempt');assert.equal(row.decided_by_name,'管理员测试姓名')
  })
  await no('a decided declaration can no longer be changed by the player',()=>skip(1,32,'schedule',{version:2}),'PEER_SATISFACTION_LOCKED')
  await no('nor replaced by a rating',()=>rate(1,32,5,{version:2}),'PEER_SATISFACTION_LOCKED')
  await ok('staff can reverse the decision',async()=>{
    assert.equal((await decide(11,32,1,'rejected',2)).decision,'rejected');assert.equal(await state(32,1),'pending')
  })
  await matching(34,[7,8,9])
  await skip(7,34,'schedule');await skip(8,34,'schedule')
  await ok('two of three declaring is not enough',async()=>assert.equal(await state(34,7),'pending'))
  await skip(9,34,'self_notice',{note:ten})
  await ok('every member declaring lifts the debt for the whole group',async()=>{
    for(const m of [7,8,9]) assert.equal(await state(34,m),'not_played')
  })
  await ok('a submitted peer review still counts as completed',async()=>{
    await call(7,'player_submit_round_peer_feedback_v2',[round(34),member(8),4,'一二三四五六七八九十一二三四五六七八九十',0,null,null,0,null,true])
    assert.equal(await state(34,7),'completed')
  })
  await ok('every write leaves an audit row',async()=>{
    const rows=await query('SELECT action,count(*)::int n FROM private.round_satisfaction_audit GROUP BY action ORDER BY action')
    assert.deepEqual(Object.fromEntries(rows.map(r=>[r.action,r.n])),{decided:2,not_played:6,rated:5})
  })
  const queue=(a,status='pending',page=1,size=30)=>call(a,'admin_list_activity_not_played',[status,page,size])
  const pending=a=>call(a,'admin_count_pending_activity_not_played')
  const overview=async(a,n)=>(await call(a,'admin_list_activity_satisfaction_overview')).activities.find(x=>x.round_id===round(n))
  await ok('the queue lists only declarations that still wait for staff',async()=>{
    const data=await queue(11)
    assert.equal(await pending(11),1);assert.deepEqual({total:data.total,count:data.pending_count,n:data.rows.length},{total:1,count:1,n:1})
    const row=data.rows[0]
    assert.deepEqual({round:row.round_id,name:row.round_name,member:row.member_id,status:row.status,reason:row.reason,declared:row.group.map(g=>g.declared)},
      {round:round(31),name:'活动31',member:member(6),status:'pending',reason:'other_noshow',declared:[false]})
  })
  await ok('the full list puts waiting declarations first and keeps every status',async()=>{
    const data=await queue(11,'all')
    assert.equal(data.total,5);assert.equal(data.rows[0].status,'pending')
    assert.deepEqual(data.rows.map(r=>r.status).sort(),['auto_exempt','auto_exempt','auto_exempt','pending','rejected'])
    assert.deepEqual((await queue(11,'all',2,2)).rows.length,2);assert.equal((await queue(11,'all',3,2)).rows.length,1)
  })
  await ok('the per-activity list uses the same rows and status',async()=>{
    const row=(await admin(11,31)).not_played[0]
    assert.deepEqual({round:row.round_id,status:row.status,member:row.member_id},{round:round(31),status:'pending',member:member(6)})
  })
  await ok('the overview has one row per new activity with totals only',async()=>{
    assert.deepEqual(await overview(11,20),undefined)
    const event=await overview(11,30)
    assert.deepEqual({kind:event.kind,p:event.participant_count,rated:event.rated_count,avg:Number(event.average),low:event.low_count,skip:event.not_played_count,wait:event.pending_count},
      {kind:'event',p:3,rated:3,avg:4,low:1,skip:0,wait:0})
    const matched=await overview(11,31)
    assert.deepEqual({kind:matched.kind,rated:matched.rated_count,avg:Number(matched.average),skip:matched.not_played_count,wait:matched.pending_count},
      {kind:'matching',rated:1,avg:3,skip:1,wait:1})
    assert.deepEqual({rated:(await overview(11,34)).rated_count,avg:(await overview(11,34)).average,skip:(await overview(11,34)).not_played_count,wait:(await overview(11,34)).pending_count},
      {rated:0,avg:null,skip:3,wait:0})
    assert.ok(!JSON.stringify(await call(11,'admin_list_activity_satisfaction_overview')).includes(member(1)))
  })
  await ok('a member who reviewed a partner anyway no longer waits for staff',async()=>{
    await call(6,'player_submit_round_peer_feedback_v2',[round(31),member(5),4,'一二三四五六七八九十一二三四五六七八九十',0,null,null,0,null,true])
    assert.equal(await pending(11),0);assert.equal((await queue(11)).total,0)
    assert.equal((await queue(11,'all')).rows.find(r=>r.member_id===member(6)).status,'reviewed')
    assert.equal((await admin(11,31)).not_played[0].status,'reviewed');assert.equal((await overview(11,31)).pending_count,0)
  })
  await ok('a test account counts only inside a test activity',async()=>{
    await query('UPDATE public.members SET is_test=true WHERE id=$1',[member(3)])
    assert.equal((await admin(11,30)).rated_count,2);assert.equal((await overview(11,30)).rated_count,2)
    await query('UPDATE public.match_rounds SET is_test=true WHERE id=$1',[round(30)])
    assert.equal((await admin(11,30)).rated_count,3);assert.equal((await overview(11,30)).is_test,true)
    await query('UPDATE public.match_rounds SET is_test=false WHERE id=$1',[round(30)]);await query('UPDATE public.members SET is_test=false WHERE id=$1',[member(3)])
  })
  await no('an unknown queue filter is rejected',()=>queue(11,'exempt'),'PEER_SATISFACTION_INVALID')
  await no('an oversized page is rejected',()=>queue(11,'all',1,101),'PEER_PAGINATION_INVALID')
  for(const [who,actor] of [['a player',1],['a moderator',12]]) {
    await no(who+' cannot read the queue',()=>queue(actor),'PEER_ADMIN_REQUIRED')
    await no(who+' cannot read the pending count',()=>pending(actor),'PEER_ADMIN_REQUIRED')
    await no(who+' cannot read the overview',()=>call(actor,'admin_list_activity_satisfaction_overview'),'PEER_ADMIN_REQUIRED')
  }
  await no('an anonymous visitor cannot read the overview',()=>call(null,'admin_list_activity_satisfaction_overview',[],'anon'),'permission denied')
  await ok('anonymising a member removes their words and their name from others',async()=>{
    await query('UPDATE public.members SET anonymized_at=now() WHERE id=$1',[member(2)])
    assert.equal((await query('SELECT note FROM private.round_satisfaction WHERE round_id=$1 AND member_id=$2',[round(30),member(2)]))[0].note,'')
    assert.deepEqual((await query('SELECT named_member_ids v FROM private.round_satisfaction WHERE round_id=$1 AND member_id=$2',[round(32),member(1)]))[0].v,[])
    assert.equal((await query("SELECT count(*)::int n FROM private.round_satisfaction_audit WHERE member_id=$1 AND after_values<>'{}'::jsonb",[member(2)]))[0].n,0)
  })
  await no('a player cannot read the table',()=>as(1,()=>query('SELECT * FROM private.round_satisfaction')),'permission denied')
  await no('a player cannot call the internal exemption helper',()=>as(1,()=>query('SELECT activity_satisfaction.review_exempt($1,$2)',[round(31),member(5)])),'permission denied')
  await no('an anonymous visitor cannot call the player reader',()=>call(null,'player_get_activity_satisfaction',[round(30)],'anon'),'permission denied')
  console.log('PASS '+passed+' activity satisfaction checks')
} finally { await db.close() }
`
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
try {await new AsyncFunction('assert','PGlite','readFileSync','fileURLToPath','auditRoot',setup+baseline+tests)(assert,PGlite,readFileSync,fileURLToPath,root)}
catch(error){console.error({message:error.message,where:error.where,query:error.query,stack:error.stack?.split('\n').slice(-4).join('\n')});process.exitCode=1}
