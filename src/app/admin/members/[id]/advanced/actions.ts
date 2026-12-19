"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/auth/admin"
import {
  fetchMember360,
  memberCenterErrorMessage,
  updateMemberSection,
  upsertLegacyMemberRecord,
} from "@/lib/queries/member-center"
import type { MemberCenterRecord } from "@/types"
import { ACCOUNT_FIELDS, currentAccountValue, normalizeAccountValue, type AccountField } from "@/lib/member-master/account-edit"
import { adminAuditReasonIsValid } from "@/lib/member-master/audit-reason"
import { isVersionTime } from "@/lib/queries/member-approval"

type AdvancedSection = "account" | "quiz" | "roles" | "workflow"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ALLOWED_KEYS: Record<AdvancedSection, Set<string>> = {
  account: new Set(ACCOUNT_FIELDS.map(([key]) => key)),
  quiz: new Set(["answers", "score_e", "score_a", "score_o", "score_c", "score_n", "personality_type", "completed_at"]),
  roles: new Set(["roles"]),
  workflow: new Set(["profile_stage", "onboarding_step"]),
}
const LEGACY_EDITABLE_KEYS = new Set([
  "member_no",
  "full_name",
  "gender",
  "school",
  "department",
  "interest_tags",
  "social_tags",
  "game_mode",
  "compatibility_score",
  "session_count",
  "match_history",
  "claim_status",
])

export async function updateAdvancedMemberSectionAction(input: {
  memberId: string
  section: AdvancedSection
  payload: MemberCenterRecord
  reason: string
  expectedUpdatedAt?: string
  clearField?: AccountField
}): Promise<{ success: true } | { success: false; error: string }> {
  const admin = await requireAdmin()
  if (admin.role !== "super_admin") return { success: false, error: "仅超级管理员可以修改该分区" }
  if (!UUID_PATTERN.test(input.memberId)) return { success: false, error: "成员 ID 无效" }
  const reason = typeof input.reason === "string" ? input.reason.trim() : ""
  if (!adminAuditReasonIsValid(reason)) return { success: false, error: "请填写 4–500 个字符的修改原因" }
  const allowed = ALLOWED_KEYS[input.section]
  if (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) {
    return { success: false, error: "提交内容无效" }
  }
  const keys = Object.keys(input.payload)
  if (!allowed || keys.length === 0 || keys.some((key) => !allowed.has(key))) {
    return { success: false, error: "提交内容包含该分区不允许修改的字段" }
  }

  try {
    let payload = input.payload
    if (input.section === "account") {
      if (keys.length !== 1) return { success: false, error: "一次只能修改一个账号字段" }
      const definition = ACCOUNT_FIELDS.find(([key]) => key === keys[0])
      if (!definition) return { success: false, error: "账号字段无效" }
      const [field, label, canClear] = definition
      const raw = input.payload[field]
      const value = typeof raw === "string" ? normalizeAccountValue(field, raw) : ""
      if (raw === null) {
        if (!canClear || input.clearField !== field) return { success: false, error: `请单独确认清空${label}` }
      } else if (!value || input.clearField !== undefined) {
        return { success: false, error: `请填写有效的${label}` }
      }
      if (field === "membership_type" && !["player", "staff"].includes(value)) {
        return { success: false, error: "会员类型无效" }
      }
      if (!isVersionTime(input.expectedUpdatedAt)) {
        return { success: false, error: "成员资料版本无效，请刷新后重试" }
      }
      const current = await fetchMember360(input.memberId)
      if (current.member.updatedAt !== input.expectedUpdatedAt) {
        return { success: false, error: "成员资料已更新，请刷新后重新核对" }
      }
      if (value === currentAccountValue(current, field)) {
        return { success: false, error: `${label}没有变化` }
      }
      payload = { [field]: raw === null ? null : value }
    }
    await updateMemberSection({
      memberId: input.memberId,
      section: input.section,
      payload,
      reason,
      ...(input.section === "account" ? { expectedUpdatedAt: input.expectedUpdatedAt } : {}),
    })
    revalidatePath("/admin/members")
    revalidatePath(`/admin/members/${input.memberId}`)
    if (input.section === "account") {
      for (const path of ["/admin/community/members", "/app", "/app/profile", "/app/profile/edit"]) revalidatePath(path)
    }
    return { success: true }
  } catch (error) {
    console.error(`[updateAdvancedMemberSectionAction:${input.section}]`, error)
    return { success: false, error: memberCenterErrorMessage(error) }
  }
}

export async function updateLegacyMemberAction(input: {
  memberId: string
  legacyId: string
  payload: MemberCenterRecord
  reason: string
}): Promise<{ success: true } | { success: false; error: string }> {
  const admin = await requireAdmin()
  if (admin.role !== "super_admin") {
    return { success: false, error: "仅超级管理员可以修改历史来源原始记录" }
  }
  if (!UUID_PATTERN.test(input.memberId) || !UUID_PATTERN.test(input.legacyId)) {
    return { success: false, error: "成员或历史记录 ID 无效" }
  }
  const reason = input.reason.trim()
  if (reason.length < 4 || reason.length > 500) {
    return { success: false, error: "请填写 4–500 个字符的修改原因" }
  }
  if (!input.payload || Array.isArray(input.payload)) {
    return { success: false, error: "历史记录内容无效" }
  }
  const keys = Object.keys(input.payload)
  if (keys.length === 0 || keys.some((key) => !LEGACY_EDITABLE_KEYS.has(key))) {
    return { success: false, error: "提交内容包含不可修改的 ID、关联字段或技术时间" }
  }

  try {
    await upsertLegacyMemberRecord({
      legacyId: input.legacyId,
      payload: input.payload,
      reason,
    })
    revalidatePath("/admin/members")
    revalidatePath(`/admin/members/${input.memberId}`)
    return { success: true }
  } catch (error) {
    console.error("[updateLegacyMemberAction]", error)
    return { success: false, error: memberCenterErrorMessage(error) }
  }
}
