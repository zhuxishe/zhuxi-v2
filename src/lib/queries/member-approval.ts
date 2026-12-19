import { createClient } from "@/lib/supabase/server"
import { memberCenterErrorMessage, MemberCenterRpcError } from "./member-center"

export interface DecisionVersion {
  updatedAt: string
  status: string
  ignoredAt: string | null
}

export interface RestorePreview {
  section: string
  updatedAt: string
  token: string
  endsIgnore: boolean
  changes: { field: string; current: unknown; target: unknown }[]
}

type ReviewRpc = "admin_decide_member_application" | "admin_preview_member_restore" | "admin_restore_member_section_checked"
interface ApprovalClient {
  rpc(name: ReviewRpc, args: Record<string, unknown>): PromiseLike<{
    data: Record<string, unknown> | null
    error: { code?: string; message: string } | null
  }>
}

export function isVersionTime(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && Number.isFinite(Date.parse(value))
}

async function runApprovalRpc(name: ReviewRpc, memberId: string, args: Record<string, unknown>) {
  const client = await createClient() as unknown as ApprovalClient
  const { data, error } = await client.rpc(name, { p_member_id: memberId, ...args })
  if (error) throw new MemberCenterRpcError(name, error)
  if (data?.member_id !== memberId.toLowerCase() || !isVersionTime(data?.updated_at)) throw new Error("APPROVAL_ACK_MISSING")
  return data
}

export function decisionErrorMessage(error: unknown) {
  if (error instanceof Error) {
    if (error.message.includes("VERSION_CONFLICT")) return "资料、审批或忽略状态已更新，请刷新并重新核对。"
    if (error.message.includes("MEMBER_DECISION_UNAVAILABLE")) return "当前账号不可审批，请核对账号状态。"
    if (error.message.includes("APPROVAL_ACK_MISSING")) return "未确认操作结果，请先刷新核对。"
    if (error instanceof MemberCenterRpcError && ["PGRST202", "42883"].includes(error.code ?? "")) {
      return "后台审批保护功能尚未就绪，请联系系统管理员。"
    }
  }
  return memberCenterErrorMessage(error)
}

export async function decideMemberApplication(memberId: string, status: string, reason: string, expected: DecisionVersion) {
  const result = await runApprovalRpc("admin_decide_member_application", memberId, {
    p_status: status, p_reason: reason, p_expected_updated_at: expected.updatedAt,
    p_expected_status: expected.status, p_expected_ignored_at: expected.ignoredAt,
  })
  if (result.section !== "application" || !result.event_id || !result.data || typeof result.data !== "object"
    || !("status" in result.data) || result.data.status !== status) throw new Error("APPROVAL_ACK_MISSING")
}

export async function previewMemberRestore(memberId: string, eventId: string | number): Promise<RestorePreview> {
  const row = await runApprovalRpc("admin_preview_member_restore", memberId, { p_event_id: eventId })
  if (row.event_id !== String(eventId) || typeof row.section !== "string" || typeof row.token !== "string"
      || !/^[a-f0-9]{64}$/.test(row.token) || typeof row.ends_ignore !== "boolean"
      || !isVersionTime(row.updated_at) || !Array.isArray(row.changes)
      || !row.changes.every(c => c && typeof c.field === "string" && "current" in c && "target" in c)) {
    throw new Error("APPROVAL_ACK_MISSING")
  }
  return { section: row.section, updatedAt: row.updated_at, token: row.token, endsIgnore: row.ends_ignore, changes: row.changes }
}

export async function restoreReviewedSection(input: {
  memberId: string; eventId: string | number; reason: string
  updatedAt: string; token: string; confirmed: boolean
}) {
  const result = await runApprovalRpc("admin_restore_member_section_checked", input.memberId, {
    p_event_id: input.eventId, p_reason: input.reason, p_expected_updated_at: input.updatedAt,
    p_preview_token: input.token, p_confirm_full: input.confirmed,
  })
  if (!result.event_id || String(result.restored_from_event_id) !== String(input.eventId)) throw new Error("APPROVAL_ACK_MISSING")
}
