import { activityCommentLength } from "@/lib/activity-reviews/comment"
import { isReviewUuid, validReviewReason } from "@/lib/activity-reviews/validation"
import { NOT_PLAYED_NAMES_OTHERS, NOT_PLAYED_NOTE_MIN, NOT_PLAYED_NOTE_REQUIRED, NOT_PLAYED_REASONS, SATISFACTION_NOTE_MAX, SATISFACTION_TAGS } from "./constants"
import type { DecideNotPlayedInput, DeclareNotPlayedInput, NotPlayedReason, SaveSatisfactionInput } from "./types"

const ALL_TAGS = new Set(Object.values(SATISFACTION_TAGS).flat())
const validVersion = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0

export function missingNotPlayedNote(reason: NotPlayedReason | null, note: string) {
  return reason && NOT_PLAYED_NOTE_REQUIRED.includes(reason) ? Math.max(0, NOT_PLAYED_NOTE_MIN - activityCommentLength(note)) : 0
}
export function validateSatisfaction(input: SaveSatisfactionInput): string | null {
  if (!input || !isReviewUuid(input.roundId) || !validVersion(input.expectedVersion)) return "PEER_INVALID_INPUT"
  if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5) return "PEER_SATISFACTION_INVALID"
  if (!Array.isArray(input.tags) || input.tags.length > 5 || new Set(input.tags).size !== input.tags.length
    || input.tags.some(tag => !ALL_TAGS.has(tag))) return "PEER_SATISFACTION_INVALID"
  return typeof input.note === "string" && activityCommentLength(input.note) <= SATISFACTION_NOTE_MAX ? null : "PEER_SATISFACTION_INVALID"
}
/** The group size is checked again by the database, which knows the published group. */
export function validateNotPlayed(input: DeclareNotPlayedInput): string | null {
  if (!input || !isReviewUuid(input.roundId) || !validVersion(input.expectedVersion)) return "PEER_INVALID_INPUT"
  if (!NOT_PLAYED_REASONS.includes(input.reason) || typeof input.note !== "string"
    || activityCommentLength(input.note) > SATISFACTION_NOTE_MAX) return "PEER_SATISFACTION_INVALID"
  if (!Array.isArray(input.memberIds) || input.memberIds.length > 50 || input.memberIds.some(id => !isReviewUuid(id))
    || new Set(input.memberIds).size !== input.memberIds.length) return "PEER_INVALID_INPUT"
  if (input.memberIds.length > 0 && !NOT_PLAYED_NAMES_OTHERS.includes(input.reason)) return "PEER_INVALID_INPUT"
  return missingNotPlayedNote(input.reason, input.note) > 0 ? "PEER_SATISFACTION_NOTE_REQUIRED" : null
}
export function validateNotPlayedDecision(input: DecideNotPlayedInput): string | null {
  if (!input || !isReviewUuid(input.roundId) || !isReviewUuid(input.memberId) || !validVersion(input.expectedVersion)
    || !["exempt", "rejected"].includes(input.decision)) return "PEER_INVALID_INPUT"
  return validReviewReason(input.reason) ? null : "PEER_REASON_REQUIRED"
}
