export type SatisfactionKind = "event" | "matching"
export type NotPlayedReason = "schedule" | "other_notice" | "other_noshow" | "self_notice" | "self_noshow" | "other"
export type NotPlayedDecision = "exempt" | "rejected"
/** "reviewed": the member reviewed a partner anyway, so nothing waits for staff. */
export type NotPlayedStatus = NotPlayedDecision | "auto_exempt" | "reviewed" | "pending"

export interface SatisfactionRecord {
  outcome: "rated" | "not_played"
  stars: number | null
  tags: string[]
  note: string
  reason: NotPlayedReason | null
  namedMemberIds: string[]
  decision: NotPlayedDecision | null
  version: number
  updatedAt: string
}
export interface SatisfactionGroupMember { memberId: string; fullName: string; nickname: string | null }
/** Present only for an activity that collects satisfaction ratings. */
export interface ActivitySatisfactionState {
  kind: SatisfactionKind
  canSubmit: boolean
  canDeclareNotPlayed: boolean
  group: SatisfactionGroupMember[]
  record: SatisfactionRecord | null
  reviewExempt: boolean
}
export interface SaveSatisfactionInput { roundId: string; stars: number; tags: string[]; note: string; expectedVersion: number }
export interface DeclareNotPlayedInput { roundId: string; reason: NotPlayedReason; note: string; memberIds: string[]; expectedVersion: number }
export interface SatisfactionActionResult { success?: boolean; error?: string; state?: ActivitySatisfactionState }
export type SaveSatisfactionAction = (input: SaveSatisfactionInput) => Promise<SatisfactionActionResult>
export type DeclareNotPlayedAction = (input: DeclareNotPlayedInput) => Promise<SatisfactionActionResult>

export interface AdminSatisfactionRating { stars: number; tags: string[]; note: string; memberId?: string; fullName?: string; updatedAt?: string }
export interface AdminNotPlayedRow {
  /** Present on rows read across activities. */
  roundId?: string
  roundName?: string
  isTest?: boolean
  memberId: string
  fullName: string
  nickname: string | null
  reason: NotPlayedReason
  note: string
  resultId: string
  named: string[]
  group: { fullName: string; declared: boolean }[]
  status: NotPlayedStatus
  decisionReason: string | null
  decidedByName: string | null
  decidedAt: string | null
  version: number
  updatedAt: string
}
export interface AdminActivitySatisfaction {
  kind: SatisfactionKind
  canViewNames: boolean
  participantCount: number
  ratedCount: number
  average: number | null
  lowCount: number
  distribution: Record<1 | 2 | 3 | 4 | 5, number>
  tags: { tag: string; praiseCount: number; improveCount: number }[]
  ratings: AdminSatisfactionRating[]
  notPlayed: AdminNotPlayedRow[]
}
export interface DecideNotPlayedInput { roundId: string; memberId: string; decision: NotPlayedDecision; expectedVersion: number; reason: string }
export type DecideNotPlayedAction = (input: DecideNotPlayedInput) => Promise<{ success?: boolean; error?: string }>

export type NotPlayedQueueFilter = "pending" | "all"
export interface AdminNotPlayedQueue { rows: AdminNotPlayedRow[]; total: number; page: number; pageSize: number; pendingCount: number }
export interface AdminSatisfactionOverviewRow {
  roundId: string
  roundName: string
  kind: SatisfactionKind
  isTest: boolean
  endedAt: string | null
  closesAt: string | null
  participantCount: number
  ratedCount: number
  average: number | null
  lowCount: number
  notPlayedCount: number
  pendingCount: number
}
/** "unavailable" means the database has not been upgraded for these views yet. */
export type AdminSatisfactionResult<T> = { status: "ready"; data: T } | { status: "unavailable" }
