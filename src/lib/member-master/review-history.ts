import type { MemberAuditEvent, MemberCenterRecord } from "@/types/member-center"

export const AUDIT_FILTERS = {
  all: "全部记录", decisions: "审核操作", staff: "工作人员操作", player: "玩家本人操作",
  system: "系统自动操作", account: "账号管理操作",
} as const
export type AuditFilter = keyof typeof AUDIT_FILTERS | "review"

export function normalizeAuditFilter(input?: string): AuditFilter {
  return input && Object.hasOwn(AUDIT_FILTERS, input) ? input as AuditFilter : "all"
}

export function actionKey(event: MemberAuditEvent): string {
  return String(event.action_type ?? event.action ?? event.operation ?? "member_change")
}

const DECISIONS: Record<string, string> = {
  approved: "通过申请", rejected: "拒绝申请", pending: "恢复待审核", inactive: "标记非活动",
}

/** Edits to interview metadata also contain a complete status snapshot. */
export function reviewAction(event: MemberAuditEvent): string | null {
  const key = actionKey(event)
  if (key === "onboarding_submitted") return "提交入会申请"
  if (event.values_redacted || event.anonymized_subject) return null
  if (event.section === "application_queue" && key === "related_record_change") {
    if (event.after_values?.auto_closed === true) return null
    if (event.after_values?.ignored === true) return "忽略申请"
    if (event.after_values?.ignored === false) return "恢复待处理"
  }
  if (event.section !== "application" || !["admin_section_update", "admin_restore"].includes(key)) return null
  const from = event.before_values?.status
  const to = event.after_values?.status
  if (typeof from !== "string" || typeof to !== "string" || from === to ||
      !Object.hasOwn(DECISIONS, from) || !Object.hasOwn(DECISIONS, to)) return null
  return key === "admin_restore" ? "纠正审批状态" : DECISIONS[to]
}

export function isReviewDecision(event: MemberAuditEvent) {
  return event.section === "application" && actionKey(event) !== "onboarding_submitted" && !!reviewAction(event)
}

export function actorType(event: MemberAuditEvent) {
  const role = event.actor_role_snapshot
  if (event.after_values?.auto_closed === true && event.section === "application_queue") return "system"
  if (role === "admin" || role === "super_admin" || event.actor_admin_id ||
      ["admin", "restore"].includes(String(event.source))) return "staff"
  if (role === "service_role" || ["system", "migration", "import"].includes(String(event.source))) return "system"
  if (event.source === "onboarding" || actionKey(event).startsWith("onboarding_") ||
      (role === "authenticated" && ["app", "line_self_service", "line"].includes(String(event.source)))) return "player"
  if (role === "system") return "system"
  return event.actor_name ? "staff" : "unknown"
}

export function actorLabel(event: MemberAuditEvent): string {
  const type = actorType(event)
  if (type === "staff") return event.actor_name?.trim() || "工作人员（姓名未记录）"
  if (type === "player") return "玩家本人"
  return type === "system" ? "系统" : "操作人未记录"
}

export function includesAudit(event: MemberAuditEvent, filter: AuditFilter): boolean {
  if (filter === "all") return true
  if (filter === "review") return !!reviewAction(event)
  if (filter === "decisions") return !!reviewAction(event) && actionKey(event) !== "onboarding_submitted"
  if (filter === "account") {
    return ["account", "lifecycle", "roles", "duplicates"].includes(event.section ?? "")
      || ["member_created", "member_lifecycle_update", "service_identity_link", "account_status_change",
        "member_anonymized", "member_hard_deleted", "auth_delete_completed"].includes(actionKey(event))
  }
  return actorType(event) === filter
}

export function auditTitle(event: MemberAuditEvent, fallback: string) {
  const decision = reviewAction(event)
  if (decision) return decision
  const key = actionKey(event)
  if (key === "related_record_change" && event.section === "application_queue" && event.after_values?.auto_closed) {
    return "审批状态变更，自动结束忽略标记"
  }
  if (key === "account_status_change") {
    switch (event.after_values?.account_status) {
      case "active": return "重新启用账号"
      case "suspended": return "暂停账号"
      case "closed": return "关闭账号"
    }
  }
  if (key === "admin_section_update" && event.section === "application") return "修改申请资料"
  return fallback
}

// Compare actual snapshots, including missing keys. Only expand nested values on demand.
export function changedKeys(before: MemberCenterRecord | null, after: MemberCenterRecord | null) {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])
  return [...keys].filter((key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]))
}
