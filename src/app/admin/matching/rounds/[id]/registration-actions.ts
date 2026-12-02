"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/auth/admin"
import { adminRegistrationError, type AdminRegistrationAction } from "@/lib/matching/admin-registration-management"
import { normalizeAdminAuditReason } from "@/lib/member-master/audit-reason"
import { validateUuids } from "@/lib/sanitize"
import { createClient } from "@/lib/supabase/server"

export const manageRoundRegistration: AdminRegistrationAction = async (input) => {
  await requireAdmin()
  if (!input || (input.operation !== "cancel" && input.operation !== "restore") || typeof input.reason !== "string"
    || (input.expectedUpdatedAt !== null && (typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt))))) {
    return { error: "报名操作信息不完整，请刷新名单后重试。" }
  }
  try { validateUuids([input.roundId, input.submissionId]) }
  catch { return { error: "报名记录编号无效，请刷新名单后重试。" } }
  const reason = normalizeAdminAuditReason(input.reason)
  if (!reason.ok) return { error: reason.error }
  const db = await createClient()
  const { data, error } = await db.rpc("admin_manage_round_registration", {
    p_round_id: input.roundId, p_submission_id: input.submissionId, p_expected_updated_at: input.expectedUpdatedAt,
    p_operation: input.operation, p_reason: reason.reason,
  })
  if (error) return { error: adminRegistrationError(error.message), frozen: error.message.includes("ROUND_REGISTRATION_FROZEN") }
  if (!data || typeof data !== "object" || Array.isArray(data) || data.id !== input.submissionId
    || (input.operation === "cancel" ? typeof data.cancelled_at !== "string" : data.cancelled_at !== null)) {
    return { error: "未收到完整回执，请刷新名单核对实际状态。" }
  }
  revalidatePath(`/admin/matching/rounds/${input.roundId}`)
  revalidatePath("/admin/matching")
  revalidatePath("/admin/activity-reviews")
  revalidatePath("/app", "layout")
  return { success: true }
}
