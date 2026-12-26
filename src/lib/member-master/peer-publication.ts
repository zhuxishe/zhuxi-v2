import { isReviewUuid, validReviewReason } from "@/lib/activity-reviews/validation"
import type { PeerPublicationChange, PeerPublicationMode, PeerPublicationSummary } from "@/types/admin-peer-publication"

export const MODE_LABELS = { auto: "自动发布", manual: "手动指定", paused: "暂停公开" }
export const RATED_ACTIVITY_COUNT_HELP = "受评活动数用于判断合拍分公开资格，只统计收到有效评分的活动，同一场只计一次。"
export const PARTICIPATION_COUNT_HELP = "活动参与数按已结束的活动统计，与玩家端一致，含有效报名和补录。匹配活动需匹配成功或补录，取消、缺席和已确认未成行均不计入。"

export function publicationLabel(publication: PeerPublicationSummary): string {
  if (publication.state === "locked") return "未开放"
  if (publication.state === "accumulating") return "累积中"
  return publication.score != null ? publication.score.toFixed(1) + " 分" : "暂不可用"
}

export function isPublicationMode(value: unknown): value is PeerPublicationMode {
  return value === "auto" || value === "manual" || value === "paused"
}

export function isPublicationScore(value: unknown): value is number {
  return typeof value === "number" && value >= 1 && value <= 5 && Number.isInteger(value * 10)
}

export function validatePublicationChange(input: PeerPublicationChange): string | null {
  if (!input || !isReviewUuid(input.memberId) || !isPublicationMode(input.mode)
    || !Number.isSafeInteger(input.version) || input.version < 0) return "信息无效，请刷新页面后重试。"
  if (input.mode === "manual" && !isPublicationScore(input.score)) return "请输入 1.0 至 5.0 分，最多保留一位小数。"
  if (input.mode !== "manual" && input.score !== null) return "只有手动指定时可以填写分数。"
  if (!validReviewReason(input.reason)) return "请填写 4 至 500 个字符的操作原因。"
  if (typeof input.note !== "string" || Array.from(input.note.trim()).length > 2000) return "内部备注请勿超过 2000 个字符。"
  return null
}
