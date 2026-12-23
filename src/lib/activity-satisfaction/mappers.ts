import { record, rows } from "@/lib/activity-reviews/mappers"
import { NOT_PLAYED_REASONS } from "./constants"
import type { ActivitySatisfactionState, AdminActivitySatisfaction, AdminNotPlayedQueue, AdminNotPlayedRow, AdminSatisfactionOverviewRow, NotPlayedReason, NotPlayedStatus, SatisfactionRecord } from "./types"

const text = (value: unknown, fallback = "") => typeof value === "string" ? value : fallback
const nullable = (value: unknown) => typeof value === "string" ? value : null
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
const reason = (value: unknown) => NOT_PLAYED_REASONS.includes(value as NotPlayedReason) ? value as NotPlayedReason : null

function mapRecord(value: unknown): SatisfactionRecord | null {
  const r = record(value)
  if (r.outcome !== "rated" && r.outcome !== "not_played") return null
  return {
    outcome: r.outcome, stars: typeof r.stars === "number" ? r.stars : null, tags: strings(r.tags), note: text(r.note),
    reason: reason(r.reason), namedMemberIds: strings(r.named_member_ids),
    decision: r.decision === "exempt" || r.decision === "rejected" ? r.decision : null,
    version: count(r.version), updatedAt: text(r.updated_at),
  }
}
/** Null means the activity does not collect satisfaction ratings. */
export function mapSatisfactionState(value: unknown): ActivitySatisfactionState | null {
  const r = record(value)
  if (r.enabled !== true || (r.kind !== "event" && r.kind !== "matching")) return null
  return {
    kind: r.kind, canSubmit: r.can_submit === true, canDeclareNotPlayed: r.can_declare_not_played === true,
    group: rows(r.group).map(g => ({ memberId: text(g.member_id), fullName: text(g.full_name), nickname: nullable(g.nickname) })),
    record: mapRecord(r.record), reviewExempt: r.review_exempt === true,
  }
}
function mapNotPlayed(r: Record<string, unknown>): AdminNotPlayedRow | null {
  const value = reason(r.reason)
  if (!value) return null
  const status = ["exempt", "rejected", "auto_exempt", "reviewed"].includes(String(r.status)) ? r.status as NotPlayedStatus : "pending"
  return {
    ...(typeof r.round_id === "string" ? { roundId: r.round_id, roundName: text(r.round_name), isTest: r.is_test === true } : {}),
    memberId: text(r.member_id), fullName: text(r.full_name), nickname: nullable(r.nickname), reason: value, note: text(r.note),
    resultId: text(r.result_id), named: strings(r.named),
    group: rows(r.group).map(g => ({ fullName: text(g.full_name), declared: g.declared === true })),
    status, decisionReason: nullable(r.decision_reason), decidedByName: nullable(r.decided_by_name), decidedAt: nullable(r.decided_at),
    version: count(r.version), updatedAt: text(r.updated_at),
  }
}
export function mapAdminSatisfaction(value: unknown): AdminActivitySatisfaction | null {
  const r = record(value), distribution = record(r.distribution)
  if (r.enabled !== true || (r.kind !== "event" && r.kind !== "matching")) return null
  return {
    kind: r.kind, canViewNames: r.can_view_names === true, participantCount: count(r.participant_count), ratedCount: count(r.rated_count),
    average: r.average === null || r.average === undefined ? null : Number(r.average), lowCount: count(r.low_count),
    distribution: { 1: count(distribution["1"]), 2: count(distribution["2"]), 3: count(distribution["3"]), 4: count(distribution["4"]), 5: count(distribution["5"]) },
    tags: rows(r.tags).map(t => ({ tag: text(t.tag), praiseCount: count(t.praise_count), improveCount: count(t.improve_count) })),
    ratings: rows(r.ratings).map(item => ({
      stars: count(item.stars), tags: strings(item.tags), note: text(item.note),
      ...(typeof item.member_id === "string" ? { memberId: item.member_id, fullName: text(item.full_name), updatedAt: text(item.updated_at) } : {}),
    })),
    notPlayed: rows(r.not_played).map(mapNotPlayed).filter((row): row is AdminNotPlayedRow => row !== null),
  }
}
const average = (value: unknown) => value === null || value === undefined ? null : Number(value)
export function mapAdminNotPlayedQueue(value: unknown): AdminNotPlayedQueue {
  const r = record(value)
  return { rows: rows(r.rows).map(mapNotPlayed).filter((row): row is AdminNotPlayedRow => row !== null),
    total: count(r.total), page: Math.max(1, count(r.page)), pageSize: count(r.page_size) || 30, pendingCount: count(r.pending_count) }
}
export function mapAdminSatisfactionOverview(value: unknown): AdminSatisfactionOverviewRow[] {
  return rows(record(value).activities).flatMap((r) => r.kind === "event" || r.kind === "matching" ? [{
    roundId: text(r.round_id), roundName: text(r.round_name), kind: r.kind, isTest: r.is_test === true,
    endedAt: nullable(r.ended_at), closesAt: nullable(r.closes_at), participantCount: count(r.participant_count),
    ratedCount: count(r.rated_count), average: average(r.average), lowCount: count(r.low_count),
    notPlayedCount: count(r.not_played_count), pendingCount: count(r.pending_count),
  }] : [])
}
