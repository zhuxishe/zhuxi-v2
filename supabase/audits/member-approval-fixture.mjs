// Isolated PostgreSQL checks. This script never connects to a live database.
// PGLITE_MODULE may point to an installed @electric-sql/pglite entry point.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const root = process.env.PENDING_IGNORE_TEST_ROOT || fileURLToPath(new URL('../../', import.meta.url))
const read = path => readFileSync(root + '/' + path, 'utf8')
const migrationName = readdirSync(root + '/supabase/migrations').find(name => name.endsWith('_pending_application_ignore.sql'))
assert.ok(migrationName, 'Missing pending application ignore migration')
const migration = read('supabase/migrations/' + migrationName)
const master = read('supabase/migrations/20260829175645_user_member_master_v1.sql')
const profile = read('supabase/migrations/20260717133952_player_profile_v1.sql')

function extractFunction(source, name) {
  const start = Math.max(source.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`), source.indexOf(`CREATE FUNCTION ${name}(`))
  assert.ok(start >= 0, `Missing real SQL function ${name}`)
  const definition = source.slice(start)
  const delimiter = /AS (\$[a-z_]*\$)/i.exec(definition)
  assert.ok(delimiter, name)
  const end = definition.indexOf(delimiter[1] + ';', delimiter.index + delimiter[0].length)
  assert.ok(end >= 0, name)
  return definition.slice(0, end + delimiter[1].length + 1)
}

function extractTable(source, name) {
  const pattern = new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?${name.replaceAll('.', '\\.')} \\(`, 'i')
  const match = pattern.exec(source)
  assert.ok(match, `Missing real SQL table ${name}`)
  return source.slice(match.index, source.indexOf('\n);', match.index) + 3)
}

export async function createMemberApprovalFixture() {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT jsonb_build_object('role', current_setting('request.jwt.claim.role', true))$$;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb DEFAULT '{}');
    GRANT USAGE ON SCHEMA public, auth, private TO anon, authenticated, service_role;
  `)
  for (const name of ['001_core_members.sql', '002_admin_interview.sql', '003_supplementary.sql']) {
    await db.exec(read('supabase/migrations/' + name))
  }
  await db.exec(`
    ALTER TABLE public.members
      ADD COLUMN is_test boolean NOT NULL DEFAULT false,
      ADD COLUMN account_status text NOT NULL DEFAULT 'active',
      ADD COLUMN profile_stage text NOT NULL DEFAULT 'submitted',
      ADD COLUMN record_source text NOT NULL DEFAULT 'app',
      ADD COLUMN record_scope text NOT NULL DEFAULT 'current',
      ADD COLUMN membership_type text NOT NULL DEFAULT 'player',
      ADD COLUMN onboarding_step smallint NOT NULL DEFAULT 4,
      ADD COLUMN last_profile_saved_at timestamptz,
      ADD COLUMN submitted_at timestamptz DEFAULT now(),
      ADD COLUMN account_linked_at timestamptz,
      ADD COLUMN anonymized_at timestamptz,
      ADD COLUMN line_user_id text,
      ADD COLUMN wechat_openid text;
  `)
  await db.exec(extractTable(read('supabase/migrations/017_personality_quiz.sql'), 'public.personality_quiz_results'))
  await db.exec(extractTable(read('supabase/migrations/006_maintenance.sql'), 'public.member_verification'))
  await db.exec(extractTable(profile, 'private.member_profile_audit_log'))
  await db.exec(master.slice(master.indexOf('ALTER TABLE private.member_profile_audit_log\n'), master.indexOf('CREATE INDEX IF NOT EXISTS member_profile_audit_snapshot_created_idx')))
  for (const name of [
    'private.member_master_is_admin', 'private.member_master_is_super_admin',
    'private.member_master_current_admin_id', 'private.member_master_changed_fields',
    'private.member_master_validate_payload_keys', 'private.member_master_jsonb_text_array',
    'private.member_master_prepare_audit_event', 'private.member_master_reject_audit_mutation',
    'private.member_master_section_snapshot', 'private.member_master_apply_admin_section',
  ]) await db.exec(extractFunction(master, name))
  for (const name of ['private.peer_current_admin', 'private.peer_lock_admin']) {
    await db.exec(extractFunction(read('supabase/migrations/20261002165912_round_peer_reviews.sql'), name))
  }
  await db.exec(extractFunction(read('supabase/migrations/20260830162310_admin_create_missing_member_identity.sql'), 'public.admin_update_member_section'))
  for (const name of ['private.member_master_audit_member_change', 'private.member_master_sync_lifecycle']) {
    await db.exec(extractFunction(read('supabase/migrations/20260902073905_archive_historical_member_records.sql'), name))
  }
  await db.exec(extractFunction(read('supabase/migrations/20260907194820_player_profile_consistency.sql'), 'private.player_profile_require_submission_before_approval'))
  await db.exec(`
    CREATE TRIGGER member_master_sync_lifecycle BEFORE INSERT OR UPDATE OF status, member_number, user_id, email, line_user_id, wechat_openid, account_status, profile_stage, record_source, record_scope, onboarding_step, account_linked_at, anonymized_at ON public.members FOR EACH ROW EXECUTE FUNCTION private.member_master_sync_lifecycle();
    CREATE TRIGGER member_master_audit_member_change AFTER INSERT OR UPDATE OF status, member_number, account_status, anonymized_at ON public.members FOR EACH ROW EXECUTE FUNCTION private.member_master_audit_member_change();
    CREATE TRIGGER member_profile_audit_prepare BEFORE INSERT ON private.member_profile_audit_log FOR EACH ROW EXECUTE FUNCTION private.member_master_prepare_audit_event();
    CREATE TRIGGER member_profile_audit_append_only BEFORE UPDATE OR DELETE ON private.member_profile_audit_log FOR EACH ROW EXECUTE FUNCTION private.member_master_reject_audit_mutation();
    CREATE TRIGGER player_profile_require_submission_before_approval BEFORE UPDATE OF status ON public.members FOR EACH ROW EXECUTE FUNCTION private.player_profile_require_submission_before_approval();
    GRANT SELECT ON public.members, public.member_identity, public.admin_users TO authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION private.member_master_is_admin(), private.member_master_is_super_admin() TO authenticated;
    REVOKE ALL ON FUNCTION public.admin_update_member_section(uuid,text,jsonb,text,timestamptz) FROM PUBLIC, anon, service_role;
    GRANT EXECUTE ON FUNCTION public.admin_update_member_section(uuid,text,jsonb,text,timestamptz) TO authenticated;
    -- Observe all canonical member writes, including timestamp-only updates.
    CREATE TABLE private.fixture_member_writes(member_id uuid, operation text);
    CREATE FUNCTION private.fixture_observe_member_write() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN INSERT INTO private.fixture_member_writes VALUES(NEW.id,TG_OP); RETURN NEW; END$$;
    CREATE TRIGGER fixture_observe_member_write AFTER UPDATE ON public.members FOR EACH ROW EXECUTE FUNCTION private.fixture_observe_member_write();
  `)

  const uuid = (kind, n) => `${kind}0000000-0000-0000-0000-${String(n).padStart(12, '0')}`
  const user = n => uuid(1, n)
  const member = n => uuid(2, n)
  const adminId = uuid(3, 900)
  for (const [n, role, name] of [[900, 'admin', 'Fixture administrator'], [901, 'super_admin', 'Fixture super administrator']]) {
    await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)', [user(n), `admin-${n}@fixture.local`])
    await db.query('INSERT INTO public.admin_users(id,user_id,email,name,role) VALUES($1,$2,$3,$4,$5)', [uuid(3, n), user(n), `admin-${n}@fixture.local`, name, role])
  }
  async function fixture(n, options = {}) {
    await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)', [user(n), `member-${n}@fixture.local`])
    await db.query(`INSERT INTO public.members(id,user_id,email,status,profile_stage,onboarding_step,record_source,record_scope)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [member(n), options.source === 'legacy' ? null : user(n), options.source === 'legacy' ? null : `member-${n}@fixture.local`, options.status || 'pending', options.stage || 'submitted', options.step ?? 4, options.source || 'app', options.scope || 'current'])
    if (options.identity !== false) await db.query(`INSERT INTO public.member_identity(member_id,full_name,gender,age_range,nationality,current_city,hobby_tags,activity_type_tags,personality_self_tags)
      VALUES($1,$2,'other','23-25','中国','东京',ARRAY['fixture'],ARRAY['fixture'],ARRAY['fixture'])`, [member(n), `Fixture member ${n}`])
  }
  async function asUser(n, operation, role = 'authenticated') {
    await db.exec('BEGIN')
    try {
      await db.exec('SET LOCAL ROLE ' + role)
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.role',$2,true)", [n ? user(n) : '', role])
      const result = await operation()
      await db.exec('COMMIT')
      return result
    } catch (error) {
      await db.exec('ROLLBACK')
      throw error
    }
  }
  const updatedAt = async n => (await db.query('SELECT updated_at::text AS value FROM public.members WHERE id=$1', [member(n)])).rows[0].value
  const ignoredAt = async n => (await db.query('SELECT ignored_at::text AS value FROM public.member_application_ignores WHERE member_id=$1', [member(n)])).rows[0]?.value
  const setIgnored = (actor, n, ignored, reason, expectedUpdatedAt, expectedIgnoredAt = null, role = 'authenticated') => asUser(actor, () => db.query('SELECT public.admin_set_pending_application_ignored($1,$2,$3,$4::timestamptz,$5::timestamptz) AS result', [member(n), ignored, reason, expectedUpdatedAt, expectedIgnoredAt]), role)
  const approve = (actor, n, reason, expectedUpdatedAt, role = 'authenticated') => asUser(actor, () => db.query('SELECT public.admin_approve_pending_application($1,$2,$3::timestamptz) AS result', [member(n), reason, expectedUpdatedAt]), role)
  async function check(name, run) { await run(); console.log('PASS ' + name) }
  async function rejects(operation, pattern) {
    await assert.rejects(operation, error => {
      assert.ok(pattern.test(error.message + ' ' + error.code), `Unexpected SQL rejection: ${error.message} (${error.code})`)
      return true
    })
  }


  await db.exec(migration)
  await db.exec(extractFunction(read('supabase/migrations/20260830163614_fix_member_restore_and_quiz_answers.sql'),'public.admin_restore_member_event'))
  for (const name of ['010_multi_interviewer.sql','011_eval_interviewer_name.sql','012_eval_attractiveness.sql']) await db.exec(read('supabase/migrations/'+name))
  const comp=read('supabase/migrations/20261023080436_member_composite_scores.sql')
  await db.exec(comp.slice(comp.indexOf('CREATE OR REPLACE FUNCTION public.sync_attractiveness_score()'),comp.indexOf('CREATE FUNCTION private.member_composite_score_erase_mirror()')))
  const trig=read('supabase/migrations/013_gin_indexes_rpc.sql')
  await db.exec(trig.slice(trig.indexOf('CREATE TRIGGER on_eval_upsert_sync_score'),trig.indexOf('FOR EACH ROW EXECUTE FUNCTION public.sync_attractiveness_score();')+'FOR EACH ROW EXECUTE FUNCTION public.sync_attractiveness_score();'.length))
  return {db,fixture,asUser,member,user,updatedAt,ignoredAt,setIgnored,approve,extractFunction,read,check,rejects}
}
