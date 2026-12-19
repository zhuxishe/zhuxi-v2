"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/auth/admin"
import { normalizeAdminAuditReason } from "@/lib/member-master/audit-reason"
import { decisionErrorMessage, isVersionTime, previewMemberRestore, restoreReviewedSection } from "@/lib/queries/member-approval"

type RestoreSubject = { memberId: string; eventId: string | number }

async function checkRestoreSubject(input: RestoreSubject) {
  const admin = await requireAdmin()
  if (admin.role !== "super_admin") return "仅超级管理员可以恢复审计事件"
  if (typeof input?.memberId !== "string" || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(input.memberId)
    || !["number", "string"].includes(typeof input.eventId) || !/^[1-9]\d{0,18}$/.test(String(input.eventId))) {
    return "成员或审计事件无效，请刷新核对。"
  }
  return null
}

export async function previewMemberAuditAction(input: RestoreSubject) {
  const problem = await checkRestoreSubject(input)
  if (problem) return { success: false as const, error: problem }
  try {
    const preview = await previewMemberRestore(input.memberId, input.eventId)
    return { success: true as const, preview }
  } catch (error) {
    return { success: false as const, error: decisionErrorMessage(error) }
  }
}

export async function restoreMemberAuditAction(input: RestoreSubject & {
  reason: string; updatedAt: string; token: string; confirmed: boolean
}): Promise<{ success: true } | { success: false; error: string }> {
  const problem = await checkRestoreSubject(input)
  if (problem) return { success: false, error: problem }
  if (input.confirmed !== true || !isVersionTime(input.updatedAt) || typeof input.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)) {
    return { success: false, error: "请重新预览差异，并确认恢复整个分区。" }
  }
  const reason = normalizeAdminAuditReason(typeof input.reason === "string" ? input.reason : "")
  if (!reason.ok) return { success: false, error: reason.error }
  try {
    await restoreReviewedSection({ ...input, reason: reason.reason })
    for (const path of ["/admin", "/admin/members", "/admin/members/pending", `/admin/members/${input.memberId}`,
      `/admin/members/${input.memberId}/interview`, "/admin/community/members", "/app", "/app/profile", "/app/profile/edit"]) {
      revalidatePath(path)
    }
    return { success: true }
  } catch (error) {
    return { success: false, error: decisionErrorMessage(error) }
  }
}
