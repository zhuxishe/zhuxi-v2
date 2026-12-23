import type { NotPlayedReason, SatisfactionKind } from "./types"

export const SATISFACTION_TAGS: Record<SatisfactionKind, readonly string[]> = {
  event: ["content", "organization", "atmosphere", "venue", "value"],
  matching: ["script", "schedule", "partner", "contact"],
}
export const NOT_PLAYED_REASONS: readonly NotPlayedReason[] = ["schedule", "other_notice", "other_noshow", "self_notice", "self_noshow", "other"]
/** Reasons that blame someone, admit fault or are free-form need a written explanation. */
export const NOT_PLAYED_NOTE_REQUIRED: readonly NotPlayedReason[] = ["other_noshow", "self_notice", "self_noshow", "other"]
/** Reasons about other members; a group larger than a pair must say who. */
export const NOT_PLAYED_NAMES_OTHERS: readonly NotPlayedReason[] = ["other_notice", "other_noshow"]
export const SATISFACTION_NOTE_MAX = 200
export const NOT_PLAYED_NOTE_MIN = 10
/** Four stars and above ask what went well; three and below ask what to improve. */
export const SATISFACTION_PRAISE_FROM = 4
