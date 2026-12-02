"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/auth/admin"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { getRoundPurpose, isRoundSetupError, normalizeRoundConfig, roundAnswerStructure, ROUND_SETUP_ERROR } from "@/lib/matching/round-config"
import { validateRoundDraft, validateRoundPublishing } from "@/lib/matching/round-config-validation"
import { parseSurveyOpening } from "@/lib/matching/survey-opening"
import { formatTokyoDateTimeLocal } from "@/lib/player-activity/tokyo-datetime"
import type { RoundContentDraft } from "@/types/matching-round"
import type { Json } from "@/types/database.types"
import { capacitySaveError, INVALID_CAPACITY, validRoundCapacity, type RoundCapacityChange } from "@/lib/matching/admin-registration-capacity"

type SaveRoundResult = { revision: number; error?: never } | { error: string; revision?: never }

function revalidateRound(roundId: string) {
  for (const path of ["/app", "/app/matching", "/app/matching/survey", "/app/matches", "/admin/matching", `/admin/matching/rounds/${roundId}`, `/admin/matching/rounds/${roundId}/edit`]) revalidatePath(path)
  revalidatePath("/app/scripts/large/[id]", "page")
}

function contentSaveError(error: { code?: string; message: string; details?: string }) {
  if (isRoundSetupError(error)) return ROUND_SETUP_ERROR
  if (error.message.includes("ROUND_DELETED") || error.message.includes("ROUND_NOT_FOUND")) return "轮次已删除，请返回匹配管理"
  if (error.message.includes("ROUND_STRUCTURE_LOCKED")) return "已有新回答，问题结构已锁定，请刷新或复制为新一期"
  console.error("[saveRoundContent]", error)
  return "内容保存失败，请检查时间及问题设置后重试"
}

async function saveWithCapacity(db: Awaited<ReturnType<typeof createClient>>, roundId: string, revision: number, change: RoundCapacityChange, content: Json | null): Promise<SaveRoundResult> {
  const result = await db.rpc("admin_save_round_with_capacity", {
    p_round_id: roundId, p_expected_revision: revision, p_expected_capacity: change.expected,
    p_capacity: change.limit, p_content: content,
  })
  if (result.error) return { error: capacitySaveError(result.error) ?? contentSaveError(result.error) }
  if (typeof result.data !== "number") return { error: "保存结果无法确认，请刷新页面后核对。" }
  revalidateRound(roundId)
  return { revision: result.data }
}

export async function saveRoundContent(roundId: string, expectedRevision: number, draft: RoundContentDraft | null, capacity?: RoundCapacityChange): Promise<SaveRoundResult> {
  await requireAdmin()
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return { error: "配置版本无效，请刷新页面" }
  if (capacity !== undefined && (!capacity || !validRoundCapacity(capacity.expected) || !validRoundCapacity(capacity.limit))) return { error: INVALID_CAPACITY }
  const db = await createClient()
  if (!draft) {
    if (!capacity) return { error: "请选择需要保存的修改。" }
    return saveWithCapacity(db, roundId, expectedRevision, capacity, null)
  }
  const validated = validateRoundDraft(draft)
  if (validated.error || !validated.config) return { error: validated.error ?? "内容配置无效" }
  const parsed = parseSurveyOpening(draft, new Date(0))
  if (parsed.error) return { error: parsed.error }
  const { data: round, error } = await db.from("match_rounds").select("*").eq("id", roundId).single()
  if (error || !round || round.deleted_at) return { error: "轮次不存在或已删除" }
  if (!("config_revision" in round)) return { error: ROUND_SETUP_ERROR }
  if (round.config_revision !== expectedRevision) return { error: "内容已被其他管理员修改，请刷新后重试" }
  // Keep stored seconds when the minute-precision editor has not changed a field.
  const window = {
    survey_start: draft.surveyStart === formatTokyoDateTimeLocal(round.survey_start) ? round.survey_start : parsed.window.survey_start,
    survey_end: draft.surveyEnd === formatTokyoDateTimeLocal(round.survey_end) ? round.survey_end : parsed.window.survey_end,
  }
  if (round.status === "open") {
    const windowChanged = Date.parse(round.survey_start) !== Date.parse(window.survey_start)
      || Date.parse(round.survey_end) !== Date.parse(window.survey_end)
    if (windowChanged) {
      const opening = parseSurveyOpening(draft)
      if (opening.error) return { error: opening.error }
    }
    const publishingError = validateRoundPublishing(draft.purpose, validated.config)
    if (publishingError) return { error: publishingError }
  }
  const { count, error: countError } = await createAdminClient().from("match_round_submissions").select("id", { count: "exact", head: true }).eq("round_id", roundId)
  if (countError) return { error: "无法确认已有回答，请稍后重试" }
  const previousPurpose = getRoundPurpose(round.purpose)
  const registrationDatesEditable = previousPurpose === "registration" && draft.purpose === "registration"
  const activityDatesChanged = round.activity_start !== draft.activityStart || round.activity_end !== draft.activityEnd
  const structureChanged = previousPurpose !== draft.purpose
    || (!registrationDatesEditable && activityDatesChanged)
    || roundAnswerStructure(previousPurpose, normalizeRoundConfig(round.content_config)) !== roundAnswerStructure(draft.purpose, validated.config)
  if (structureChanged && ((count ?? 0) > 0 || round.status === "matched")) return { error: registrationDatesEditable ? "已有报名，不能修改用途或问题结构；请复制为新一期" : "已有回答或匹配结果，不能修改用途、活动时间或问题结构；请复制为新一期" }
  const fields = {
    round_name: draft.roundName.trim(), purpose: draft.purpose, content_config: validated.config as unknown as Json,
    ...window, activity_start: draft.activityStart, activity_end: draft.activityEnd,
  }
  if (capacity) return saveWithCapacity(db, roundId, expectedRevision, capacity, fields)
  const { data: changed, error: updateError } = await db.from("match_rounds").update(fields)
    .eq("id", roundId).eq("config_revision", expectedRevision).select("config_revision").maybeSingle()
  if (updateError) return { error: updateError.message.includes("ROUND_CAPACITY_UNAVAILABLE")
    ? "该轮次的报名人数限制已变更，请刷新后核对。" : contentSaveError(updateError) }
  if (!changed) return { error: "内容已被其他管理员修改，请刷新后重试" }
  revalidateRound(roundId)
  return { revision: changed.config_revision }
}

export async function copyRound(roundId: string) {
  const admin = await requireAdmin()
  const db = await createClient()
  const { data: round, error } = await db.from("match_rounds").select("*").eq("id", roundId).single()
  if (error || !round || round.deleted_at) return { error: "轮次不存在或已删除" }
  if (!("config_revision" in round)) return { error: ROUND_SETUP_ERROR }
  const { data: copy, error: copyError } = await db.from("match_rounds").insert({
    round_name: `${round.round_name.slice(0, 150)}（副本）`, purpose: round.purpose,
    content_config: round.content_config, survey_start: round.survey_start,
    survey_end: round.survey_end,
    activity_start: round.activity_start, activity_end: round.activity_end, status: "draft", created_by: admin.id,
  }).select("id").single()
  if (copyError || !copy) return { error: isRoundSetupError(copyError) ? ROUND_SETUP_ERROR : "复制失败，请稍后重试" }
  revalidatePath("/admin/matching")
  return { roundId: copy.id }
}
