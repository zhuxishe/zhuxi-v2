// Run with PGLITE_MODULE pointing to an installed @electric-sql/pglite module.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (file) => readFileSync(root + file, 'utf8')
const db = new PGlite()
const master = read('supabase/migrations/20260829175645_user_member_master_v1.sql')
const extract = (name) => { const start = master.indexOf('CREATE OR REPLACE FUNCTION ' + name); return master.slice(start, master.indexOf('$function$;', start) + 12) }
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT jsonb_build_object('role', current_setting('request.jwt.claim.role',true))$$;
CREATE TABLE public.admin_users(user_id uuid PRIMARY KEY, role text);
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, raw_app_meta_data jsonb);
CREATE TABLE public.members(id uuid PRIMARY KEY, user_id uuid, email text, status text, profile_stage text, record_source text, record_scope text,
 is_test boolean NOT NULL DEFAULT false, onboarding_step smallint, last_profile_saved_at timestamptz, submitted_at timestamptz, created_at timestamptz, updated_at timestamptz, member_number text, account_status text);
CREATE TABLE public.member_identity(member_id uuid PRIMARY KEY, full_name text, nickname text, school_name text);
CREATE TABLE public.legacy_members(id uuid PRIMARY KEY, canonical_member_id uuid, full_name text, school text, member_no text, created_at timestamptz);
GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
INSERT INTO public.admin_users VALUES ('00000000-0000-0000-0000-000000000001','super_admin'),('00000000-0000-0000-0000-000000000002','admin');`)
await db.exec(extract('private.member_master_is_admin()'))
await db.exec(extract('private.member_master_is_super_admin()'))
await db.exec(extract('public.admin_list_member_directory('))
await db.exec(read('supabase/migrations/20261002151147_member_directory_filters.sql'))
const id = (n) => `10000000-0000-0000-0000-${String(n).padStart(12,'0')}`
await db.exec(`
CREATE TABLE public.member_application_ignores(member_id uuid PRIMARY KEY, reason text);
INSERT INTO public.members(id,user_id,email,status,profile_stage,record_source,record_scope,is_test,
 onboarding_step,created_at,updated_at,member_number,account_status)
SELECT ('10000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 ('10000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid, 'contact'||n||'@example.test',
 CASE n WHEN 7 THEN 'approved' WHEN 8 THEN 'rejected' WHEN 9 THEN 'inactive' ELSE 'pending' END,
 CASE n WHEN 1 THEN 'not_started' WHEN 2 THEN 'in_progress' WHEN 5 THEN 'complete' ELSE 'submitted' END,
 'app', CASE WHEN n=10 THEN 'historical' ELSE 'current' END, n=11,
 CASE WHEN n=1 THEN 0 WHEN n=2 THEN 1 WHEN n=3 THEN 3 ELSE 4 END,
 '2026-01-01'::date+n*interval '1 minute','2026-03-01'::date-n*interval '1 minute','ZXS_'||n,
 CASE n WHEN 12 THEN 'closed' WHEN 13 THEN 'suspended' WHEN 14 THEN 'unbound' ELSE 'active' END
FROM generate_series(1,120) n;
INSERT INTO auth.users SELECT user_id, 'auth'||member_number||'@example.test', '{"providers":["email"]}'::jsonb FROM public.members;
INSERT INTO public.member_identity
SELECT id, '测试'||member_number, '昵称'||member_number,
 CASE WHEN member_number IN ('ZXS_2','ZXS_3','ZXS_5') THEN '早稲田大学' ELSE '自定义大学' END
FROM public.members WHERE member_number NOT IN ('ZXS_1','ZXS_4');
INSERT INTO public.member_application_ignores
SELECT id,'Do not return private notes' FROM public.members WHERE member_number IN ('ZXS_6','ZXS_7','ZXS_8','ZXS_11','ZXS_120');
`)
const snapshot = async () => (await db.query(`SELECT
 (SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM public.members m) AS members,
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY member_id) FROM public.member_application_ignores a) AS ignores`)).rows
const before = await snapshot()
await db.exec(read('supabase/migrations/20261219121000_member_review_directory.sql'))
async function query(opts={}, role='authenticated', admin=1) {
  await db.exec('BEGIN')
  try {
    await db.exec('SET LOCAL ROLE '+role)
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true)",[`00000000-0000-0000-0000-${String(admin).padStart(12,'0')}`,role])
    return (await db.query('SELECT public.admin_list_member_review_directory($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result',
      [opts.page??1,opts.size??50,opts.search??null,opts.status??null,opts.account??'active',opts.stage??null,opts.source??null,opts.schools??null,opts.sort??'default',opts.order??'default',opts.summary??false])).rows[0].result
  } finally { await db.exec('ROLLBACK') }
}
const totals=await query({summary:true})
assert.deepEqual(totals,{total:115,unsubmitted:4,pending:106,ignored:2,approved:1,rejected:1,inactive:1})
for (const [status,count] of Object.entries(totals)) {
  const opts={status:status==='total'?null:status}
  const first=await query(opts)
  assert.equal(first.total,count)
  const items=[...first.items]
  for (let page=2;page<=first.total_pages;page++) items.push(...(await query({...opts,page})).items)
  assert.equal(new Set(items.map(item=>item.member_id)).size,count)
  assert.ok(items.every(item=>item.account_status==='active'))
  if (status!=='total') assert.ok(items.every(item=>status==='unsubmitted'
    ? ['not_started','in_progress'].includes(item.review_status) : item.review_status===status))
}
console.log('PASS all dashboard counts match complete filtered lists across pages, including old ignore markers')
assert.equal((await query({status:'not_started'})).total,1)
assert.equal((await query({status:'in_progress'})).total,3)
assert.equal((await query({status:'in_progress',stage:'in_progress'})).total,1)
assert.equal((await query({status:'pending',source:'line'})).total,0)
assert.equal((await query({status:'pending',account:'suspended'})).total,1)
assert.equal((await query({status:'pending',account:'closed'})).total,1)
assert.equal((await query({status:'pending',page:999})).page,3)
assert.equal((await query({status:'pending',page:999})).items.length,6)
assert.equal((await query({status:'pending',search:'昵称ZXS_5',schools:['早大']})).items[0].member_id,id(5))
const schools=await query({status:'unsubmitted',order:'count_desc',schools:['早大'],sort:'updated_asc'})
assert.equal(schools.schools.reduce((total,item)=>total+item.count,0),4)
assert.deepEqual(schools.items.map(x=>x.member_id),[id(3),id(2)])
assert.equal((await query({status:'ignored',sort:'number_asc'})).items[0].member_id,id(6))
console.log('PASS stage, account, search, school aliases, grouped counts, ordering and page clamping')
const normal=await query({status:'ignored',sort:'number_asc'},'authenticated',2)
assert.ok(normal.items.every(item=>item.member_number===null&&item.auth_email===null&&item.auth_providers.length===0))
assert.ok(!JSON.stringify(normal).includes('Do not return private notes'))
assert.equal((await query({search:'authZXS_6@'},'authenticated',2)).total,0)
assert.equal((await query({search:'authZXS_6@'})).total,1)
assert.deepEqual(normal.items,(await query({status:'ignored'},'authenticated',2)).items)
await assert.rejects(query({},'anon'),/permission denied/)
await assert.rejects(query({},'service_role'),/permission denied/)
await assert.rejects(query({},'authenticated',3),/ADMIN_REQUIRED/)
await assert.rejects(query({summary:true},'authenticated',3),/ADMIN_REQUIRED/)
await assert.rejects(query({status:'bogus'}),/FILTER_INVALID/)
await assert.rejects(query({page:0}),/PAGINATION_INVALID/)
await db.query("SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)")
assert.ok((await db.query('SELECT public.admin_list_member_directory_filtered() AS result')).rows[0].result.items.length)
assert.deepEqual(await snapshot(),before)
console.log('PASS privileges, redaction, invalid inputs, unchanged old RPC and unchanged data')
await db.close()
