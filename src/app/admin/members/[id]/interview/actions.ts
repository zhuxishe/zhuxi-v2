"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/auth/admin"
import { fetchMember360, memberCenterErrorMessage } from "@/lib/queries/member-center"
import { normalizeAdminAuditReason } from "@/lib/member-master/audit-reason"
import { decideMemberApplication, decisionErrorMessage, isVersionTime, type DecisionVersion } from "@/lib/queries/member-approval"
import { getDecisionConflict } from "@/lib/queries/member-approval-conflict"
import { memberApprovalBlockReason } from "@/lib/member-master/approval"
import type { InterviewEvalFormData } from "@/types"
import { EVAL_DIMENSIONS } from "@/lib/constants/interview"
import { saveMemberInterview } from "@/lib/queries/member-interview"

export async function submitInterviewEval(
  memberId: string,
  data: InterviewEvalFormData,
  interviewDate: string | null | undefined,
  rawReason: string,
  expectedUpdatedAt: string,
) {
  await requireAdmin()
  const reasonResult = normalizeAdminAuditReason(typeof rawReason === "string" ? rawReason : "")
  if (!reasonResult.ok) return { error: reasonResult.error }
  if (!isVersionTime(expectedUpdatedAt)) {
    return { error: "成员资料版本无效，请刷新后重试" }
  }
  if (interviewDate != null && (typeof interviewDate !== "string"
    || !/^\d{4}-\d{2}-\d{2}$/.test(interviewDate)
    || !Number.isFinite(Date.parse(interviewDate))
    || new Date(interviewDate).toISOString().slice(0, 10) !== interviewDate)) {
    return { error: "请填写有效面试日期" }
  }

  try {
    const updatedAt = await saveMemberInterview({
      memberId,
      expectedUpdatedAt,
      interviewDate,
      evaluation: Object.fromEntries([
        ...EVAL_DIMENSIONS.map(({ key }) => key), "risk_level", "risk_notes", "interviewer_notes",
      ].map((key) => [key, data[key as keyof InterviewEvalFormData]])),
      reason: reasonResult.reason,
    })
    revalidatePath("/admin/members")
    revalidatePath("/admin/members/pending")
    revalidatePath(`/admin/members/${memberId}`)
    revalidatePath(`/admin/members/${memberId}/interview`)
    return { success: true as const, updatedAt }
  } catch (error) {
    console.error("[submitInterviewEval]", error)
    return { error: memberCenterErrorMessage(error) }
  }
}

export async function updateMemberStatus(memberId: string, status: string, rawReason: string, expected: DecisionVersion) {
  await requireAdmin()
  const validStatuses = ["pending", "approved", "rejected", "inactive"]
  if (!validStatuses.includes(status) || !validStatuses.includes(expected?.status) || status === expected.status) {
    return { error: "审批状态已变化或无效，请刷新核对。" }
  }
  if (!isVersionTime(expected.updatedAt) || (expected.ignoredAt !== null && !isVersionTime(expected.ignoredAt))) {
    return { error: "审批版本无效，请刷新核对。" }
  }
  const reasonResult = normalizeAdminAuditReason(typeof rawReason === "string" ? rawReason : "")
  if (!reasonResult.ok) return { error: reasonResult.error }

  try {
    if (status === "approved") {
      const currentMember = await fetchMember360(memberId)
      const approvalError = memberApprovalBlockReason(currentMember)
      if (approvalError) return { error: approvalError }
    }
    await decideMemberApplication(memberId, status, reasonResult.reason, expected)
    for (const path of ["/admin/members", "/admin/members/pending", `/admin/members/${memberId}`, "/admin",
      "/app", "/app/profile", "/app/profile/edit", "/admin/community/members"]) revalidatePath(path)
    return { success: true }
  } catch (error) {
    if (error instanceof Error && /VERSION_CONFLICT|MEMBER_DECISION_UNAVAILABLE/.test(error.message)) {
      return { error: "该申请已更新，操作未执行，请重新核对。", conflict: await getDecisionConflict(memberId) }
    }
    return { error: decisionErrorMessage(error) }
  }
}
