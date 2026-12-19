/** Account lifecycle is a separate axis. Keep these seven states aligned with member_review.classify. */
export const REVIEW_LABELS = {
  not_started: "未填写",
  in_progress: "填写中",
  pending: "待审核",
  ignored: "已忽略",
  approved: "已通过",
  rejected: "已拒绝",
  inactive: "非活动",
} as const

export type ReviewStatus = keyof typeof REVIEW_LABELS
export type ReviewInput = {
  status: string
  profileStage?: string | null
  onboardingStep?: number | null
  hasIdentity?: boolean
  ignored?: boolean | null
}

export function isReviewStatus(value: unknown): value is ReviewStatus {
  return typeof value === "string" && Object.hasOwn(REVIEW_LABELS, value)
}

export function memberReviewStatus(input: ReviewInput): ReviewStatus | null {
  const { status, profileStage, onboardingStep, hasIdentity, ignored } = input
  if (status === "approved" || status === "rejected" || status === "inactive") return status
  if (status !== "pending" || !profileStage) return null
  if (profileStage === "not_started") return "not_started"
  if (profileStage === "in_progress" || onboardingStep !== 4 || hasIdentity === false) return "in_progress"
  if (profileStage !== "submitted" && profileStage !== "complete") return null
  if (hasIdentity === undefined || typeof ignored !== "boolean") return null
  return ignored ? "ignored" : "pending"
}
