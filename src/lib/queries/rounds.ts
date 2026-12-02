import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { requireAdmin } from "@/lib/auth/admin"
import { fetchPlayerRounds } from "./player-rounds"
import { isRoundSetupError } from "@/lib/matching/round-config"
import { summarizeRoundStats, type RoundStats } from "@/lib/matching/round-stats"

/** 获取所有匹配轮次 */
export async function fetchRounds() {
  await requireAdmin()
  const supabase = await createClient()
  let { data, error } = await supabase
    .from("match_rounds")
    .select("id, round_name, status, survey_start, survey_end, activity_start, activity_end, purpose, is_test")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(100)
  if (isRoundSetupError(error)) {
    const legacy = await supabase.from("match_rounds")
      .select("id, round_name, status, survey_start, survey_end, activity_start, activity_end")
      .is("deleted_at", null)
      .order("created_at", { ascending: false }).limit(100)
    data = legacy.data?.map((round) => ({ ...round, purpose: "matching", is_test: false })) ?? null
    error = legacy.error
  }
  if (error) throw error
  return data ?? []
}

/** 获取单个轮次详情 */
export async function fetchRound(id: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("match_rounds")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .single()

  if (error) throw error
  return data
}

export async function fetchLatestRoundSessionId(roundId: string): Promise<string | null> {
  await requireAdmin()
  const db = await createClient()
  const { data, error } = await db.from("match_sessions").select("id").eq("round_id", roundId).order("created_at", { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  return data?.id ?? null
}

export async function fetchRoundHasSession(roundId: string): Promise<boolean> {
  return Boolean(await fetchLatestRoundSessionId(roundId))
}

/** The editor only needs counts to lock the question structure and preview available places. */
export async function fetchRoundSubmissionCounts(roundId: string) {
  await requireAdmin()
  const db = createAdminClient()
  const count = () => db.from("match_round_submissions").select("id", { count: "exact", head: true }).eq("round_id", roundId)
  const [all, active] = await Promise.all([count(), count().is("cancelled_at", null)])
  if (all.error || active.error) throw all.error ?? active.error
  return { total: all.count ?? 0, active: active.count ?? 0 }
}

/** 获取某轮次的所有问卷提交 */
export async function fetchRoundSubmissions(roundId: string, page = 1) {
  const admin = await requireAdmin()
  const supabase = createAdminClient()
  const columns = admin.role === "super_admin"
    ? `
      id, round_id, member_id, game_type_pref, gender_pref, availability,
      interest_tags, social_style, message, created_at, updated_at, cancelled_at, cancelled_by_staff,
      member:members (
        id, member_number, anonymized_at,
        member_identity (full_name, nickname, school_name, gender)
      )
    `
    : `
      id, round_id, member_id, created_at, updated_at, cancelled_at, cancelled_by_staff,
      member:members (
        id,
        member_identity (full_name, nickname, school_name)
      )
    `
  const query = (select: string) => supabase
    .from("match_round_submissions")
    .select(select)
    .eq("round_id", roundId)
    .order("created_at", { ascending: false })
    .order("id")
    .range((page - 1) * 500, page * 500 - 1)
  let availableColumns = columns
  const read = () => query(admin.role === "super_admin" ? `${availableColumns}, custom_answers` : availableColumns)
  let result = await read()
  if (isRoundSetupError(result.error) && result.error?.message.includes("cancelled_by_staff")) {
    availableColumns = columns.replace(", cancelled_by_staff", "")
    result = await read()
  }
  if (admin.role === "super_admin" && isRoundSetupError(result.error)) result = await query(availableColumns)
  if (result.error) throw result.error
  return result.data ?? []
}

/** 获取某轮次的问卷统计；本人性别与搭档倾向只返回聚合，不返回个人资料。 */
export async function fetchRoundStats(roundId: string): Promise<RoundStats> {
  await requireAdmin()
  const supabase = createAdminClient()
  const submissions = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from("match_round_submissions")
      .select("game_type_pref, gender_pref, availability, member:members(member_identity(gender))")
      .eq("round_id", roundId).is("cancelled_at", null).order("id").range(offset, offset + 499)
    if (error) throw error
    submissions.push(...(data ?? []))
    if (!data || data.length < 500) break
  }
  return summarizeRoundStats(submissions)
}

/** 获取当前 open 的轮次（玩家端用） */
export async function fetchOpenRound(now = new Date()) {
  const rounds = await fetchPlayerRounds(now)
  return rounds[0] ?? null
}

/** 获取最新轮次（不限状态，用于非 open 时展示状态提示） */
export async function fetchLatestRound() {
  const supabase = await createClient()
  const { data } = await supabase
    .from("match_rounds")
    .select("id, round_name, status, survey_start, survey_end")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  return data
}

/** 获取玩家在某轮次的提交 */
export async function fetchMySubmission(roundId: string, memberId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("match_round_submissions")
    .select("id, updated_at, cancelled_at, cancelled_by_staff, game_type_pref, gender_pref, availability, interest_tags, social_style, message, custom_answers")
    .eq("round_id", roundId)
    .eq("member_id", memberId)
    .maybeSingle()

  if (error) throw error
  return data
}
