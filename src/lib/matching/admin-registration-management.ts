import type { RoundRecord } from "@/types"
import { normalizeRoundConfig, getRoundPurpose } from "./round-config"
import type { MatchingRunRecord } from "./run-lifecycle"

export interface AdminRegistrationChange {
  roundId: string
  submissionId: string
  expectedUpdatedAt: string | null
  operation: "cancel" | "restore"
  reason: string
}

export type AdminRegistrationAction = (input: AdminRegistrationChange) => Promise<
  { success: true } | { error: string; frozen?: boolean }
>

export const MATCHING_REGISTRATION_FROZEN = "本轮已进入匹配流程。请在运行记录或匹配方案中核对该玩家的分组或未匹配结果。"

export function registrationManagementBlock(round: RoundRecord, runs: MatchingRunRecord[], hasSession: boolean, now: string) {
  const purpose = getRoundPurpose(round.purpose)
  if (purpose === "matching" && (round.status === "matched" || hasSession || runs.some((run) => run.status === "running" || run.status === "failed"))) {
    return MATCHING_REGISTRATION_FROZEN
  }
  if (purpose === "announcement" || !["open", "closed"].includes(round.status)) return "当前轮次状态不支持变更报名。"
  if (purpose === "registration") {
    const eventStart = normalizeRoundConfig(round.content_config).eventStart || `${round.activity_start}T00:00:00+09:00`
    const start = Date.parse(eventStart)
    if (!Number.isFinite(start)) return "活动开始时间无效，请先核对活动设置。"
    if (Date.parse(now) >= start) return "活动已开始，报名名单已锁定。请在活动互评中核对实际到场名单。"
  }
  return null
}

export function adminRegistrationError(message: string) {
  const messages: Record<string, string> = {
    ROUND_REGISTRATION_FROZEN: MATCHING_REGISTRATION_FROZEN,
    ROUND_REGISTRATION_EVENT_STARTED: "活动已开始，无法取消或恢复报名。",
    REGISTRATION_STATE_CHANGED: "报名记录已更新，请关闭此窗口，刷新名单后重新核对。",
    ROUND_REGISTRATION_FULL: "本轮名额已满，无法恢复。该玩家仍为已取消。",
    REGISTRATION_CANCEL_UNAVAILABLE: "当前轮次状态不支持此操作，请刷新名单核对。",
    REGISTRATION_MEMBER_INELIGIBLE: "该玩家当前不符合报名资格，请核对成员状态与参与范围。",
    MATCHING_PROFILE_INCOMPLETE: "该玩家的匹配资料尚未填写完整，暂时无法恢复报名。",
    REGISTRATION_REVIEW_REQUIRED: "该玩家还有待完成的活动评价，暂时无法恢复报名。",
    TEST_ROUND_MEMBER_NOT_ALLOWED: "该玩家不在本轮参与范围内，无法变更报名。",
    MEMBER_MASTER_OPERATION_REASON_REQUIRED: "操作理由需为 4–500 个字符。",
    ADMIN_REQUIRED: "当前账号没有报名管理权限。",
    ROUND_NOT_FOUND: "活动不存在或已被删除。",
    REGISTRATION_NOT_FOUND: "未找到该玩家在本轮的报名记录，请刷新名单核对。",
  }
  return Object.entries(messages).find(([code]) => message.includes(code))?.[1]
    ?? "暂时无法确认操作结果，请刷新名单核对后重试。"
}
