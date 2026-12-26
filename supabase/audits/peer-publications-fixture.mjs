// In-memory dependencies for the release tests. Only the unrelated readiness
// questionnaire is stubbed. Use actual profile RPCs, block and ban predicates.
import assert from 'node:assert/strict'

export async function setupProfiles({ db, read, query, member }) {
  await db.exec(`
    ALTER TABLE public.admin_users ADD COLUMN name text;
    UPDATE public.admin_users SET name='测试管理员';
    ALTER TABLE public.members ADD COLUMN member_number text, ADD COLUMN email text, ADD COLUMN line_user_id text;
    ALTER TABLE public.member_identity ADD COLUMN id uuid DEFAULT gen_random_uuid(),
      ADD COLUMN gender text DEFAULT 'other', ADD COLUMN school_name text, ADD COLUMN department text,
      ADD COLUMN personal_avatar_path text;
    ALTER TABLE public.member_dynamic_stats ADD COLUMN activity_count integer DEFAULT 0, ADD COLUMN last_activity_at timestamptz,
      ADD COLUMN late_count integer DEFAULT 0, ADD COLUMN no_show_count integer DEFAULT 0, ADD COLUMN updated_at timestamptz;
    ALTER TABLE private.member_profile_metrics ADD COLUMN compatibility_status text DEFAULT 'published',
      ADD COLUMN member_level smallint DEFAULT 1, ADD COLUMN score_source text DEFAULT 'initial',
      ADD COLUMN internal_note text DEFAULT '初始分', ADD COLUMN published_at timestamptz DEFAULT now(),
      ADD COLUMN updated_at timestamptz DEFAULT now(), ADD COLUMN published_by uuid, ADD COLUMN updated_by uuid;
    INSERT INTO private.member_profile_metrics(member_id,compatibility_score) SELECT id,5.0 FROM public.members;
    CREATE TABLE public.pair_relationships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      member_a_id uuid,member_b_id uuid,status text,notes text);
    CREATE TABLE public.community_profiles(id uuid PRIMARY KEY,avatar_kind text,avatar_path text,preset_avatar text);
    CREATE TABLE private.community_profile_members(profile_id uuid PRIMARY KEY,member_id uuid UNIQUE);
    INSERT INTO private.community_profile_members SELECT gen_random_uuid(),id FROM public.members;
    INSERT INTO public.community_profiles(id) SELECT profile_id FROM private.community_profile_members;
    CREATE TABLE public.community_blocks(blocker_member_id uuid,blocked_profile_id uuid);
    CREATE TABLE public.community_sanctions(member_id uuid,sanction_type text,revoked_at timestamptz,starts_at timestamptz DEFAULT now());
    CREATE TABLE public.activity_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),activity_date date,
      title text NOT NULL,
      participant_ids uuid[] NOT NULL DEFAULT '{}',no_show_member_ids uuid[] NOT NULL DEFAULT '{}',
      late_member_ids uuid[] NOT NULL DEFAULT '{}');
    CREATE FUNCTION private.member_matching_readiness(uuid) RETURNS jsonb LANGUAGE sql AS
      $$ SELECT '{"supplementary":true,"personality":true,"quiz":true}'::jsonb $$;
  `)
  await query(`UPDATE private.member_profile_metrics SET compatibility_score=4.9,score_source='manual',
    internal_note='旧人工内部备注' WHERE member_id=$1`, [member(7)])
  const install = async (file, name, delimiter = '$$;') => {
    const sql = read('supabase/migrations/' + file + '.sql')
    const start = sql.indexOf('CREATE OR REPLACE FUNCTION ' + name + '(')
    const end = sql.indexOf(delimiter, start)
    assert.ok(start >= 0 && end > start, name)
    await db.exec(sql.slice(start, end + delimiter.length))
  }
  await install('20260831234821_fix_member_readonly_authorization_lock', 'private.community_approved_member_id', '$function$;')
  for (const name of ['current_profile_id', 'can_read', 'member_for_profile', 'interaction_is_blocked']) {
    await install('20260716165130_community_v1_schema', 'private.community_' + name)
  }
  await install('20260717133952_player_profile_v1', 'public.get_community_member_profile_metrics')
  await install('20261022162627_matching_profile_readiness', 'public.get_my_profile_summary')
  // Keep the real legacy activity trigger so a positive old counter cannot be
  // mistaken for a distinct event in which a valid rating was received.
  await install('20260717133952_player_profile_v1', 'private.recalculate_member_activity_stats')
  await install('20260717133952_player_profile_v1', 'private.recalculate_activity_stats_after_change')
  await db.exec(`
    CREATE TRIGGER on_activity_change_recalculate AFTER INSERT OR UPDATE OR DELETE ON public.activity_records
      FOR EACH ROW EXECUTE FUNCTION private.recalculate_activity_stats_after_change();
    REVOKE ALL ON FUNCTION public.get_my_profile_summary(),public.get_community_member_profile_metrics(uuid)
      FROM PUBLIC,anon;
    GRANT EXECUTE ON FUNCTION public.get_my_profile_summary(),public.get_community_member_profile_metrics(uuid)
      TO authenticated;
  `)
  for (const migration of [
    '20261105095725_registration_review_gate',
    '20261117090302_unified_activity_peer_scores',
    '20261118094142_admin_peer_score_directory',
    '20261123103221_unified_peer_confirmation_and_requests',
    '20261125094930_restrict_admin_peer_scores_to_super_admin',
    '20261207072730_peer_score_directory_column_controls',
    '20261216120000_required_peer_review_comment',
    '20261223120000_activity_satisfaction',
    '20261223180000_activity_satisfaction_admin_views',
    '20261225120000_matching_review_group_scope',
    '20261225140000_matching_review_scope_speed',
  ]) await db.exec(read('supabase/migrations/' + migration + '.sql'))
}

export async function seedReviews({ createRound, signup, publishMatch, member, round, query, call }) {
  const day = days => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
  for (const n of [1, 2, 3]) {
    const matching = n === 3
    await createRound(n, {
      start: day(8 - n), end: day(5 - n), ...(matching ? { purpose: 'matching', config: {} } : {}),
    })
    for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await signup(n, m)
    if (matching) await publishMatch(n, [1, 2, 3, 4, 5, 6, 7, 8, 9])
  }
  await query(`INSERT INTO public.activity_records(title,activity_date,participant_ids,no_show_member_ids,late_member_ids)
    VALUES('迟到和缺席',current_date-2,$1,$2,$3),('八天后',current_date+8,$4,'{}','{}')`,
    [[member(6), member(8)], [member(8)], [member(6)], [member(9)]])
  await query('INSERT INTO public.member_dynamic_stats(member_id,activity_count) VALUES ($1,36),($2,27)',
    [member(1), member(7)])
  const rate = async (from, to, n, score, version = 0) =>
    (await call(from, 'player_submit_round_peer_feedback_v2', [
      round(n), member(to), score, '评论不公开，验证合拍分接口不会泄露评价人的信息。', version, null, null, 0, null, true,
    ])).review
  // 1 receives two ratings by 4 and one by 5. Reviewer means 4.5 and 2 give 3.3.
  const original = await rate(4, 1, 1, 5)
  await rate(4, 1, 2, 4)
  const decisive = await rate(5, 1, 3, 2)
  for (const n of [1, 2, 3]) await rate(4, 2, n, 5) // Only one reviewer.
  for (const m of [4, 5, 6]) await rate(m, 3, 1, 4) // Only one activity.
  return { rate, original, decisive }
}
