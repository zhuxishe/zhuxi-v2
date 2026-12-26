// Generate preview values through the real directory/detail functions, in memory only.
import { setupProfiles, seedReviews } from '../../supabase/audits/peer-publications-fixture.mjs'
import { seedParticipation } from '../../supabase/audits/admin-peer-participation-fixture.mjs'
import {mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
process.env.ROUND_REGISTRATION_CAPACITY_FIXTURE='1'
const {registrationCapacityFixture:f}=await import('../../supabase/audits/registration-review-gate-pglite.mjs')
const {db,read,call,query,member,round}=f
const dest=fileURLToPath(new URL('../../output/admin-participation-20261226/',import.meta.url))
mkdirSync(dest,{recursive:true})
const names=['林青','许知夏','韩晨','苏宁','叶澄','周扬','宋小满','王晴','赵嘉','徐言','梁雨','顾南','杨初','沈川']
const nicks=['竹叶','夏天','星野','阿宁','橙子','小周','柚子','晴天','豆沙','小言','雨点','山茶','阿初','小川']
const activities=['冬日交流会','周末桌游会','十二月匹配活动','手作体验会','平安夜聚会','新年交流会','练习场','测试场',
 '电影交流会','年末聚餐','周末剧本杀','兴趣匹配','年末匹配','冬日小组活动','周六下午茶','晚间剧本杀','插花体验','冬季徒步','假日匹配','读书会']
try {
  await setupProfiles(f)
  const {rate}=await seedReviews(f)
  for(const [from,to,n,score] of [[1,4,2,4.5],[2,4,3,5],[3,5,1,4.5],[2,5,1,4],[3,6,2,5],[1,8,3,4],[3,8,2,4.5],[5,8,1,5]])await rate(from,to,n,score)
  await db.exec(read('supabase/migrations/20261226062214_peer_publications.sql'))
  await seedParticipation(f)
  for(let i=1;i<=14;i++){
    await query('UPDATE public.member_identity SET full_name=$1,nickname=$2 WHERE member_id=$3',[names[i-1],nicks[i-1],member(i)])
    await query('UPDATE public.members SET member_number=$1 WHERE id=$2',['ZX'+String(i).padStart(3,'0'),member(i)])
  }
  await call(11,'admin_restore_unified_review_registration',[round(4),member(13),'恢复已确认的活动补录'])
  for(const i of [5,14])await call(i,'player_declare_activity_not_played',[round(16),'schedule','',[],0])
  await call(null,'refresh_peer_publications',[],'service_role')
  const list=(sort='latest_review_at',dir='desc')=>call(10,'admin_list_member_peer_scores',['',1,30,sort,dir,'all','all','all'])
  const snapshot=async newer=>{
    const directory=await list(), details={}, publications={},orders={}
    for(const row of directory.members){
      const id=row.member_id
      const detail=await call(10,'admin_get_member_peer_score_detail',[id])
      for(const a of [...detail.activity_summaries,...detail.reviews])a.round_name=activities[Number(a.round_id.slice(-12))-1]||a.round_name
      details[id]=detail
      publications[id]=(await call(10,'admin_peer_publications',[[id]]))[0]
    }
    const sorts=['latest_review_at','score','activity_count','reviewer_count','review_count','sample_status']
    if(newer)sorts.push('participation_count')
    for(const key of sorts)for(const dir of ['asc','desc'])orders[key+'-'+dir]=(await list(key,dir)).members.map(m=>m.member_id)
    writeFileSync(dest+(newer?'new':'old')+'.json',JSON.stringify({directory,details,publications,orders}))
    console.log(newer?'new':'old',directory.members.map(m=>[m.full_name,m.activity_count,m.participation_count]))
  }
  await snapshot(false)
  await db.exec(read('supabase/migrations/20261226073624_admin_peer_participation.sql'))
  await snapshot(true)
}finally{await db.close()}
