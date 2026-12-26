// The comparison calls the actual player functions before/after the migration.
// All members, signups, ratings and publication history exist only in PGlite.
import assert from 'node:assert/strict'
import { writeFileSync,mkdirSync } from 'node:fs'
import { setupProfiles,seedReviews } from '../../supabase/audits/peer-publications-fixture.mjs'
import { seedParticipation } from '../../supabase/audits/admin-peer-participation-fixture.mjs'
process.env.ROUND_REGISTRATION_CAPACITY_FIXTURE='1'
const { registrationCapacityFixture: f } = await import('../../supabase/audits/registration-review-gate-pglite.mjs')
const { db,read,call,member,round }=f
const dest=new URL('../../output/player-activity-count-20261226/',import.meta.url)
mkdirSync(dest,{recursive:true})
try {
  await setupProfiles(f)
  const {rate}=await seedReviews(f)
  await rate(4,7,3,4.5)
  await db.exec(read('supabase/migrations/20261226062214_peer_publications.sql'))
  await call(null,'refresh_peer_publications',[],'service_role')
  await seedParticipation(f)
  await db.exec(read('supabase/migrations/20261226073624_admin_peer_participation.sql'))
  const names={7:'竹溪社官方',4:'小竹',1:'青叶',2:'林夏',3:'小雨',10:'新成员'}
  const events={1:['秋季迎新派对','2026-10-10'],2:['周末交流会','2026-11-16'],3:['竹溪社12月匹配活动','2026-12-06'],11:['冬季桌游会','2026-12-11'],21:['冬季组队活动','2026-12-16']}
  const directory=await call(10,'admin_list_member_peer_scores')
  for(const after of [false,true]){
    if(after)await db.exec(read('supabase/migrations/20261226083226_player_participation_count.sql'))
    const data={}
    for(const i of [7,4,1,2,3,10]){
      const me=await call(i,'get_my_profile_summary')
      const other=await call(9,'get_community_member_profile_metrics',[me.community_profile_id])
      const activities=await call(i,after?'get_my_participated_activities':'get_my_peer_activities')
      const row=directory.members.find(m=>m.member_id===member(i))
      assert.equal(me.activity_count,other.activity_count)
      assert.equal(activities.length,me.activity_count)
      assert.equal(me.activity_count,after?row.participation_count:row.activity_count)
      const cases=activities.map(a=>{
        const n=Object.keys(events).find(k=>round(k)===a.id)
        return n?{...a,title:events[n][0],activity_date:events[n][1]}:a
      }).sort((a,b)=>b.activity_date.localeCompare(a.activity_date))
      data[i]={name:names[i],me,other,activities:cases,rated:row.activity_count,participated:row.participation_count}
    }
    assert.equal(data[7].me.activity_count,after?2:1)
    assert.equal(data[7].me.compatibility_state,'accumulating')
    writeFileSync(new URL(after?'after.json':'before.json',dest),JSON.stringify(data))
    console.log(after?'After':'Before',Object.values(data).map(d=>[d.name,d.me.activity_count,d.me.compatibility_state,d.me.compatibility_score]))
  }
}finally{await db.close()}
