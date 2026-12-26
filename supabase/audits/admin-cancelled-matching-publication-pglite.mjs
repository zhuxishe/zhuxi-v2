// Full migration replay and real TS matching/board/publication checks with isolated players.
import assert from 'node:assert/strict'
import { installCronRecorder } from './peer-publications-operations.mjs'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const { build } = await import(process.env.ESBUILD_MODULE || 'esbuild')
const root = fileURLToPath(new URL('../../',import.meta.url))
const code = await build({
  stdin: { contents: `export { prepareMatchingRunInput } from './src/lib/matching/run-input';
    export { runFullMatching } from './src/lib/matching/run-matching';
    export { buildUnmatchedDiagnostics } from './src/lib/matching/unmatched-diagnostics';
    export { inspectManualAdjustment } from './src/lib/matching/adjustment-engine';
    export { preparePublicationPreflightInput,inspectPublicationPreflight } from './src/lib/matching/publication-preflight'`,
    resolveDir:root, loader:'ts' },
  bundle:true,write:false,platform:'node',format:'esm',alias:{'@':root+'src'},
})
const engine = await import('data:text/javascript;base64,'+Buffer.from(code.outputFiles[0].contents).toString('base64'))
const db = await PGlite.create()
const scalar = async (sql,args=[]) => Object.values((await db.query(sql,args)).rows[0])[0]
const round = randomUUID(), admin = randomUUID(), adminUser = randomUUID()
const people = Array.from({length:5},()=>({id:randomUUID(),user:randomUUID(),submission:randomUUID()}))
const withdrawn = people[0]
const temp = { id:randomUUID(),submission:randomUUID(),round:randomUUID(),receipt:randomUUID() }
const withRole = async (role,uid,fn) => {
  await db.exec('BEGIN')
  try {
    await db.exec(role==='authenticated' ? 'SET LOCAL ROLE authenticated' : 'SET LOCAL ROLE service_role')
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true),set_config('request.jwt.claims',$3,true)",
      [uid,role,JSON.stringify({sub:uid,role})])
    const value = await fn()
    await db.exec('COMMIT')
    return value
  } catch(error) { await db.exec('ROLLBACK');throw error }
}
const rpc = (name,args,role='service_role',uid=adminUser) => withRole(role,uid,()=>
  scalar(`SELECT public.${name}(${args.map((_,i)=>'$'+(i+1)).join(',')})`,args))
const reason = '玩家联系工作人员退出本轮'
const change = async (person,op) => {
  const token = await scalar('SELECT updated_at::text FROM public.match_round_submissions WHERE id=$1',[person.submission])
  return rpc('admin_manage_round_registration',[person.round ?? round,person.submission,token,op,reason],'authenticated')
}
try {
  // Supabase supplies these auth/storage objects outside the repository migration history.
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions;
    CREATE TABLE auth.users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),email text,raw_app_meta_data jsonb DEFAULT '{}',raw_user_meta_data jsonb DEFAULT '{}',deleted_at timestamptz,last_sign_in_at timestamptz,email_confirmed_at timestamptz,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text UNIQUE,public boolean,allowed_mime_types text[],file_size_limit bigint);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets,name text,owner uuid,owner_id text,metadata jsonb,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),UNIQUE(bucket_id,name));
    CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1]$$;
    GRANT USAGE ON SCHEMA auth,storage,public TO anon,authenticated,service_role;
    GRANT ALL ON ALL TABLES IN SCHEMA storage TO anon,authenticated,service_role;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;`)
  const directory = root+'supabase/migrations/'
  for (const file of readdirSync(directory).filter(file=>file.endsWith('.sql')).sort()) {
    let sql = readFileSync(directory+file,'utf8')
    // PGlite has no background worker. Record the real job registration and
    // execute the full initialization SQL in the same migration replay.
    if (file === '20261226062343_peer_publication_schedule.sql') {
      await installCronRecorder(db)
      sql = sql.replace('CREATE EXTENSION IF NOT EXISTS pg_cron;', '')
    }
    try { await db.exec(sql) } catch (e) {throw Error(file+' '+e.message)}
  }
  // Import valid historical registration inputs. Re-enable every trigger before the first
  // operation under test; from here on the real workflow uses normal authenticated RPCs.
  await db.exec('BEGIN; SET LOCAL session_replication_role=replica')
  await db.query("INSERT INTO auth.users(id,email) VALUES ($1,'staff@example.invalid')",[adminUser])
  await db.query("INSERT INTO public.admin_users(id,user_id,email,name,role) VALUES($1,$2,'staff@example.invalid','管理员','admin')",[admin,adminUser])
  await db.query(`INSERT INTO public.match_rounds(id,round_name,status,purpose,survey_start,survey_end,activity_start,activity_end,content_config)
    VALUES($1,'匹配全流程退出验证','open','matching',now()-interval '1 day',now()+interval '1 day',current_date+2,current_date+5,'{}')`,[round])
  for (const [i,p] of people.entries()) {
    await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)',[p.user,`p${i}@example.invalid`])
    await db.query("INSERT INTO public.members(id,user_id,status,membership_type,record_scope,account_status) VALUES($1,$2,'approved','player','current','active')",[p.id,p.user])
    await db.query("INSERT INTO public.member_identity(member_id,full_name,gender,age_range,nationality,current_city,school_name,department,hobby_tags,personality_self_tags) VALUES($1,$2,$3,'25','测试','东京','大学','院系',ARRAY['桌游'],ARRAY['活泼'])",[p.id,'玩家'+i,'male'])
    await db.query(`INSERT INTO public.match_round_submissions(id,round_id,member_id,game_type_pref,gender_pref,availability,import_metadata)
      VALUES($1,$2,$3,'多人','都可以',jsonb_build_object((current_date+$4::int)::text,jsonb_build_array('下午')),
        jsonb_build_object('source','current','normalized_name','隔离实名导入','matched_member_id',($3::uuid)::text))`,[p.submission,round,p.id,i===4?4:2])
  }
  await db.query(`INSERT INTO public.match_rounds(id,round_name,status,purpose,survey_start,survey_end,activity_start,activity_end,content_config)
    SELECT $1,'临时会员报名恢复','open',purpose,survey_start,survey_end,activity_start,activity_end,'{}' FROM public.match_rounds WHERE id=$2`,[temp.round,round])
  await db.query(`INSERT INTO public.members(id,status,membership_type,record_scope,record_source,account_status,member_number)
    VALUES($1,'approved','player','historical','import','unbound',$2)`,[temp.id,'IMP-'+temp.round.slice(0,8)+'-001'])
  await db.query(`INSERT INTO matching_import.receipts(id,round_id,actor_admin_id,request_hash,file_sha256,plan_digest,status,reason)
    VALUES($1,$2,$3,repeat('a',64),repeat('b',64),repeat('c',32),'succeeded','合法导入临时会员')`,[temp.receipt,temp.round,admin])
  await db.query("INSERT INTO matching_import.identities(round_id,identity_key,member_id,source,created_by_request_id) VALUES($1,repeat('a',64),$2,'temp',$3)",[temp.round,temp.id,temp.receipt])
  await db.query(`INSERT INTO public.match_round_submissions(id,round_id,member_id,game_type_pref,gender_pref,availability,import_metadata)
    VALUES($1,$2,$3,'多人','都可以',jsonb_build_object((current_date+2)::text,jsonb_build_array('下午')),
      jsonb_build_object('source','temp','normalized_name','本轮临时会员'))`,[temp.submission,temp.round,temp.id])
  await db.exec('COMMIT')
  const quiz = await scalar("SELECT private.questionnaire_trusted_baseline('quiz')")
  await rpc('initialize_questionnaire_template',['quiz',quiz],'authenticated')
  assert.equal((await rpc('admin_get_matching_eligibility_summary',[temp.round,admin])).eligible_count,1)
  await change(temp,'cancel')
  await change(temp,'restore')
  assert.equal((await rpc('admin_get_matching_eligibility_summary',[temp.round,admin])).eligible_count,1)
  assert.equal(await scalar('SELECT count(*)::int FROM public.community_notifications WHERE round_id=$1',[temp.round]),0)
  await change(withdrawn,'cancel')
  assert.ok(await scalar(`SELECT EXISTS(SELECT 1 FROM private.member_profile_audit_log WHERE member_id=$1
    AND actor_admin_id=$2 AND reason=$3 AND 'cancelled_at'=ANY(changed_fields))`,[withdrawn.id,admin,reason]))
  const before = await rpc('admin_get_matching_eligibility_summary',[round,admin])
  assert.equal(before.eligible_count,4)
  assert.ok(before.exclusion_summary.some(item=>item.reason==='cancelled' && item.count===1))
  const jobId = randomUUID()
  const captured = await rpc('admin_begin_matching_run_v3',[round,jobId,admin,'退出后重新运行','核实有效报名后启动本次匹配'])
  assert.equal(captured.acquired,true,JSON.stringify(captured.run))
  await assert.rejects(change(people[1],'cancel'),/ROUND_REGISTRATION_FROZEN/)
  const pool = engine.prepareMatchingRunInput(captured.capture).engineInput
  assert.equal(pool.candidates.length,4)
  assert.ok(!pool.idMap.flat().includes(withdrawn.id))
  const run = engine.runFullMatching(pool.candidates,pool.config,new Map(pool.idMap),new Map(pool.pairRelations))
  assert.equal(run.totalMatched,3)
  assert.deepEqual(run.unmatchedIds,[people[4].id])
  await rpc('admin_stage_matching_run',[jobId,admin,captured.lease_token,pool])
  const complete = await rpc('admin_complete_matching_run_v2',[jobId,admin,captured.lease_token,run.rows,run.unmatchedIds,engine.buildUnmatchedDiagnostics(pool,run.unmatchedIds)])
  await assert.rejects(change(withdrawn,'restore'),/ROUND_REGISTRATION_FROZEN/)
  const session = complete.session_id
  const board = await rpc('admin_get_matching_board',[session,admin])
  const manual = engine.inspectManualAdjustment(engine.prepareMatchingRunInput(board.capture).engineInput,[people[1].id,people[2].id,withdrawn.id])
  assert.equal(manual.passed,false)
  assert.ok(manual.reasons.some(msg=>msg.includes('有效候选名单')))
  const preflight = await rpc('admin_prepare_match_publication',[session,admin,0])
  assert.ok(engine.inspectPublicationPreflight(engine.preparePublicationPreflightInput(preflight.capture),preflight.current_rows).passed)
  const proof = await rpc('admin_authorize_match_publication',[session,admin,0,preflight.revision_token])
  const publication = await rpc('admin_publish_checked_match_session',[session,0,'核实最终名单后发布',proof.preflight_id],'authenticated')
  assert.ok(publication.published)
  const beforeBlocked = await scalar(`SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.match_results r WHERE session_id=$1`,[session])
  await assert.rejects(change(people[1],'cancel'),/ROUND_REGISTRATION_FROZEN/)
  assert.deepEqual(await scalar(`SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.match_results r WHERE session_id=$1`,[session]),beforeBlocked)
  const recipients = (await db.query(`SELECT recipient_member_id,notification_type FROM public.community_notifications
    WHERE round_id=$1 AND notification_type IN ('matching_published','matching_unmatched','staff_signup_cancelled')`,[round])).rows
  assert.deepEqual(recipients.filter(r=>r.recipient_member_id===withdrawn.id).map(r=>r.notification_type),['staff_signup_cancelled'])
  assert.equal(recipients.filter(r=>r.notification_type==='matching_published').length,3)
  assert.deepEqual(recipients.filter(r=>r.notification_type==='matching_unmatched').map(r=>r.recipient_member_id),[people[4].id])
  assert.equal(await scalar('SELECT count(*)::int FROM matching_publication.roster r JOIN matching_publication.publications p ON p.id=r.publication_id WHERE p.round_id=$1 AND r.member_id=$2',[round,withdrawn.id]),0)
  assert.equal(await scalar('SELECT count(*)::int FROM round_registration.staff_changes WHERE round_id=$1',[round]),1)
  console.log('PASS full-replay staff cancellation, real engine and manual pool exclusion, running/draft/published freeze, and exact match/unmatched notification recipients')
} finally {await db.close()}
