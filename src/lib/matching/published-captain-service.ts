import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/auth/admin"
import { normalizeAdminAuditReason } from "@/lib/member-master/audit-reason"
import { validateUuids } from "@/lib/sanitize"
import { createClient } from "@/lib/supabase/server"

export interface PublishedCaptainRequest {
  sessionId: string
  resultId: string
  publicationVersion: number
  expectedCaptainVersion: number
  captainMemberId: string | null
  reason: string
}

export async function updatePublishedCaptain(input: PublishedCaptainRequest) {
  await requireAdmin()
  if (!input || typeof input.reason !== "string" || !Number.isSafeInteger(input.publicationVersion) || input.publicationVersion < 1
    || !Number.isSafeInteger(input.expectedCaptainVersion) || input.expectedCaptainVersion < 0) {
    return { error: "方案版本无效，请刷新后再设置队长。" }
  }
  const reason = normalizeAdminAuditReason(input.reason)
  if (!reason.ok) return { error: reason.error }
  try {
    validateUuids([input.sessionId, input.resultId, ...(input.captainMemberId === null ? [] : [input.captainMemberId])])
  } catch {
    return { error: "组别或队长无效，请重新选择。" }
  }

  const db = await createClient()
  const { data, error } = await db.rpc("admin_set_published_match_captain", {
    p_session_id: input.sessionId,
    p_result_id: input.resultId,
    p_expected_publication_version: input.publicationVersion,
    p_expected_captain_version: input.expectedCaptainVersion,
    p_captain_member_id: input.captainMemberId,
    p_reason: reason.reason,
  })
  if (error) {
    if (/STALE|VERSION|CHANGED|INACTIVE|NOT_PUBLISHED/.test(error.message)) return { error: "队长或发布状态已变化，请核对最新结果后再试。" }
    if (/MEMBER/.test(error.message)) return { error: "请从当前组员中选择队长。" }
    return { error: "未能确认队长设置，请刷新核对后再试。" }
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || data.result_id !== input.resultId
    || data.publication_version !== input.publicationVersion || data.captain_member_id !== input.captainMemberId) {
    return { error: "未能确认保存结果，请刷新核对。" }
  }
  revalidatePath(`/admin/matching/${input.sessionId}`)
  revalidatePath("/app/matches")
  revalidatePath(`/app/matches/${input.resultId}`)
  return { success: true as const }
}
