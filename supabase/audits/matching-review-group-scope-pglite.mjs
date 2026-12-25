// Isolated actual PostgreSQL migrations; no production calls. Reuses the
// established review fixtures, then applies the matching group-scope migration.
// Single-connection PGlite is not a real two-connection concurrency test.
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
  await db.exec(read('supabase/migrations/20261223120000_activity_satisfaction.sql'))
  await db.exec(read('supabase/migrations/20261223180000_activity_satisfaction_admin_views.sql'))
  const migration='supabase/migrations/20261225120000_matching_review_group_scope.sql'
  const day=offset=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10)
  const words='一二三四五六七八九十一二三四五六七八九十',details='这里是足够详细的实际情况说明'
  const rate=(m,target,n,score,options={})=>v2(m,target,n,score,{comment:words,...options})
  const report=(m,target,n)=>v2(m,target,n,null,{confirmed:false,category:'other',details})
  const noMatch=(m,target,n)=>call(m,'player_submit_peer_no_match_request',[round(n),member(target),'不想再次匹配',crypto.randomUUID(),true])
  const names=async(m,n)=>(await context(m,n)).participants.map(p=>p.member_id)
  const ids=(...people)=>people.map(member)
  const event=async(m,n)=>(await call(m,'player_list_round_peer_review_events')).events.find(e=>e.round_id===round(n))
  // One publication holding several groups, like the real December activity.
  const publishGroups=async(n,groups)=>{
    await publishMatch(n,groups[0])
    for(const [index,people] of groups.slice(1).entries()){
      const id=result(n*100+index)
      await query("INSERT INTO public.match_results(id,session_id,member_a_id,member_b_id,group_members,status,publication_version) VALUES($1,$2,$3,$4,$5,'confirmed',1)",
        [id,session(n),member(people[0]),people.length>2?null:member(people[1]),people.length>2?people.map(member):null])
      for(const person of people){
        await query("INSERT INTO matching_publication.roster(publication_id,member_id,result_id,outcome) VALUES($1,$2,$3,'matched')",[session(n),member(person),id])
        await query('INSERT INTO matching_publication.active_assignments(round_id,member_id,publication_id,result_id) VALUES($1,$2,$3,$4)',[round(n),member(person),session(n),id])
      }
    }
  }
  const matching=async(n,groups,{start=-9,end=-2}={})=>{
    await createRound(n,{purpose:'matching',status:'open',config:{},start:day(start),end:day(end)})
    for(const m of groups.flat()) await signup(n,m)
    await publishGroups(n,groups)
  }
  const addAttendee=(n,m)=>call(11,'admin_set_round_peer_review_participant',[round(n),member(m),true,'现场临时补录到场成员'])

  // Existing data on the old rule: one real cross-group score and one report.
  await matching(40,[[1,2],[3,4,5]])
  await ok('before the change every matched player is listed',async()=>assert.deepEqual(await names(3,40),ids(1,2,4,5)))
  const crossed=await rate(3,1,40,5);await report(4,1,40)
  const audit=async()=>({...await snapshot(),confirmations:await query('SELECT * FROM private.peer_interaction_confirmations ORDER BY review_id')})
  const untouched=await audit()
  await db.exec(read(migration))
  await ok('migration rewrites no version, setting, review or report',async()=>assert.deepEqual(await audit(),untouched))
  await no('migration refuses to run twice',()=>db.exec(read(migration)),'already exists')
  await db.exec('ROLLBACK')
  const readers=async()=>({events:await call(1,'player_list_round_peer_review_events'),one:await context(1,40),three:await context(3,40),four:await context(4,40)})
  const slow=await readers()
  await db.exec(read('supabase/migrations/20261225140000_matching_review_scope_speed.sql'))
  await ok('the faster readers return the same answers and rewrite nothing',async()=>{assert.deepEqual(await readers(),slow);assert.deepEqual(await audit(),untouched)})

  await ok('a pair sees only the partner',async()=>{
    const ctx=await context(1,40)
    assert.deepEqual({p:ctx.participants.map(p=>p.member_id),count:ctx.participant_count,total:ctx.total,size:ctx.group_size,added:ctx.participants[0].attendance_added},
      {p:ids(2),count:1,total:1,size:2,added:false})
    assert.equal((await event(1,40)).participant_count,1)
  })
  await ok('a larger group sees only its other members',async()=>{
    const ctx=await context(4,40)
    assert.deepEqual({p:ctx.participants.map(p=>p.member_id),size:ctx.group_size},{p:ids(3,5),size:3})
  })
  await ok('searching cannot find someone from another group',async()=>
    assert.deepEqual((await call(1,'player_get_round_peer_reviews',[round(40),'测试成员3',1,24])).participants,[]))
  await no('a stale page cannot score another group',()=>rate(1,3,40,4),'PEER_NOT_IN_GROUP')
  await no('the old direct writer still cannot bypass the current form',()=>call(1,'player_save_round_peer_review',[round(40),member(3),4,words,0]),'PEER_INTERACTION_CONFIRMATION_REQUIRED')
  await no('a new report cannot reach another group',()=>report(1,3,40),'PEER_NOT_IN_GROUP')
  await no('a no-match request cannot reach another group',()=>noMatch(1,3,40),'PEER_NOT_IN_GROUP')
  await ok('rejected attempts leave nothing behind',async()=>{
    assert.deepEqual(await audit(),untouched)
    assert.equal((await query('SELECT count(*)::int n FROM private.unified_peer_feedback_context'))[0].n,0)
  })
  await ok('partners still review each other and finish the requirement',async()=>{
    assert.equal(await state(40,1),'pending');assert.equal((await rate(1,2,40,4.5)).review.score,4.5);assert.equal(await state(40,1),'completed')
    assert.equal((await rate(5,3,40,4)).review.score,4)
  })
  await ok('partners can still report and ask not to be matched again',async()=>{
    assert.ok((await report(2,1,40)).report.id);assert.equal((await noMatch(2,1,40)).status,'pending')
    assert.equal((await context(2,40)).can_request_no_match,true)
  })
  await ok('an earlier cross-group score stays readable with its name but is locked',async()=>{
    const ctx=await context(3,40),target=ctx.history_targets.find(t=>t.member_id===member(1))
    assert.deepEqual({score:ctx.reviews[0].score,name:target.full_name,edit:target.can_review,report:target.can_report},{score:5,name:'测试成员1',edit:false,report:false})
    assert.equal(await state(40,3),'completed')
  })
  await no('an earlier cross-group score cannot be edited',()=>rate(3,1,40,1,{version:crossed.review.version}),'PEER_NOT_IN_GROUP')
  await ok('an earlier cross-group report can still be corrected and supplemented',async()=>{
    const target=(await context(4,40)).history_targets.find(t=>t.member_id===member(1))
    assert.deepEqual({edit:target.can_review,report:target.can_report},{edit:false,report:true})
    const updated=await call(4,'player_update_round_peer_report',[round(40),member(1),'other',details+'更正',1,null])
    assert.equal(updated.report.version,2)
    assert.equal((await v2(4,1,40,null,{confirmed:false,category:'other',details,reportVersion:2})).report.supplements.length,1)
  })
  await no('an earlier report does not open the door to a score',()=>rate(4,1,40,3),'PEER_NOT_IN_GROUP')
  await ok('staff can still mark the cross-group score invalid and restore it',async()=>{
    const mark=(valid,version)=>call(11,'admin_moderate_round_peer_review',[crossed.review.id,valid,version,'核实为选错评价对象'])
    const off=await mark(false,crossed.review.version);assert.equal(await state(40,3),'completed')
    await mark(true,off.version??crossed.review.version+1)
  })

  await matching(41,[[1,2],[3,4,5]])
  await addAttendee(41,6);await addAttendee(41,7)
  await ok('an added attendee is listed after the group and marked',async()=>{
    const ctx=await context(1,41)
    assert.deepEqual(ctx.participants.map(p=>[p.member_id,p.attendance_added]),[[member(2),false],[member(6),true],[member(7),true]])
    assert.deepEqual({size:ctx.group_size,count:ctx.participant_count},{size:2,count:3})
  })
  await ok('an added attendee keeps the full list',async()=>{
    const ctx=await context(6,41)
    assert.deepEqual({p:ctx.participants.map(p=>p.member_id),size:ctx.group_size,state:await state(41,6)},{p:ids(1,2,3,4,5,7),size:null,state:'pending'})
  })
  await ok('scores work in both directions with an added attendee',async()=>{
    assert.equal((await rate(1,6,41,4)).review.score,4);assert.equal((await rate(6,3,41,5)).review.score,5)
    assert.equal(await state(41,6),'completed')
  })
  await no('an added attendee does not connect two groups',()=>rate(1,3,41,4),'PEER_NOT_IN_GROUP')
  await call(11,'admin_set_round_peer_review_participant',[round(41),member(6),false,'核对后确认当天未到场'])
  await ok('a removed attendee disappears again',async()=>assert.deepEqual(await names(1,41),ids(2,7)))

  await matching(42,[[1,2],[3,4,5]])
  await query("UPDATE public.members SET account_status='closed' WHERE id=$1",[member(2)])
  await ok('nobody left to review means no requirement and no block',async()=>{
    assert.deepEqual(await names(1,42),[]);assert.equal(await state(42,1),'no_target');assert.equal(await state(42,3),'pending')
    assert.ok(!(await call(1,'player_get_registration_review_gate',[round(21)])).blockers.some(b=>b.round_id===round(42)))
    assert.ok((await call(3,'player_get_registration_review_gate',[round(21)])).blockers.some(b=>b.round_id===round(42)))
    assert.equal((await context(1,42)).can_request_no_match,false)
  })
  await query("UPDATE public.members SET account_status='active' WHERE id=$1",[member(2)])
  await query("UPDATE private.round_peer_review_settings SET closes_at=now()-interval '1 hour' WHERE round_id=$1",[round(42)])
  await no('a late submission is also limited to the group',()=>rate(1,3,42,4),'PEER_NOT_IN_GROUP')
  await ok('a late submission for the partner is accepted once',async()=>{
    assert.equal((await rate(1,2,42,4)).review.score,4);assert.equal(await state(42,1),'completed')
  })

  await createRound(43,{config:eventConfig()});for(const m of [1,2,3,4]) await signup(43,m)
  await ok('events still list every participant',async()=>{
    const ctx=await context(1,43)
    assert.deepEqual({p:ctx.participants.map(p=>p.member_id),size:ctx.group_size,added:ctx.participants.some(p=>p.attendance_added)},{p:ids(2,3,4),size:null,added:false})
    assert.equal((await rate(1,4,43,5)).review.score,5)
  })
  await ok('old registration activities still list every participant',async()=>assert.deepEqual(await names(1,1),ids(2)))
  await ok('the target list agrees with the pair rule for every member of every activity',async()=>{
    const rows=await query('SELECT count(*)::int pairs,count(*) FILTER(WHERE unified_peer_review.pair_allowed(r.id,a.id,b.id))::int allowed, '+
      'count(*) FILTER(WHERE unified_peer_review.pair_allowed(r.id,a.id,b.id) IS DISTINCT FROM COALESCE(b.id=ANY(t.ids),true))::int different '+
      'FROM public.match_rounds r CROSS JOIN public.members a CROSS JOIN LATERAL (SELECT unified_peer_review.review_targets(r.id,a.id) ids OFFSET 0) t '+
      'JOIN public.members b ON b.id<>a.id ')
    assert.equal(rows[0].different,0);assert.ok(rows[0].allowed>0&&rows[0].allowed<rows[0].pairs)
  })
  await no('a player cannot call the internal target list',()=>as(1,()=>query('SELECT unified_peer_review.review_targets($1,$2)',[round(40),member(1)])),'permission denied')
  await no('a player cannot call the internal scope helper',()=>as(1,()=>query('SELECT unified_peer_review.pair_allowed($1,$2,$3)',[round(40),member(1),member(3)])),'permission denied')
  await no('an anonymous visitor still cannot read reviews',()=>call(null,'player_get_round_peer_reviews',[round(40),'',1,24],'anon'),'permission denied')
  console.log('PASS '+passed+' matching group scope checks')
} finally { await db.close() }
`
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
try {await new AsyncFunction('assert','PGlite','readFileSync','fileURLToPath','auditRoot',setup+baseline+tests)(assert,PGlite,readFileSync,fileURLToPath,root)}
catch(error){console.error({message:error.message,where:error.where,query:error.query,stack:error.stack?.split('\n').slice(0,6).join('\n')});process.exitCode=1}
