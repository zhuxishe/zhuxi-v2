import type { PeerPublicationState, PeerPublicationSummary } from "./admin-peer-publication"

export type PeerScoreDirectorySort = "score" | "reviewer_count" | "activity_count" | "participation_count" | "review_count" | "sample_status" | "latest_review_at"
export type PeerScoreDirectoryDirection = "asc" | "desc"
export type PeerScoreSampleStatus = "ready" | "accumulating" | "unrated"
export type PeerScoreDirectoryStatus = "all" | PeerScoreSampleStatus
export type PeerScoreDirectoryReviewWindow = "all" | "7d" | "30d"

export type PeerPublicationFilter = "all" | PeerPublicationState | "manual" | "paused"

export interface PeerScoreDirectoryControls {
  publication: PeerPublicationFilter
  search: string
  status: PeerScoreDirectoryStatus
  reviewWindow: PeerScoreDirectoryReviewWindow
  sort: PeerScoreDirectorySort
  direction: PeerScoreDirectoryDirection
  page: number
}

export interface PeerScoreDirectoryMember {
  publication?: PeerPublicationSummary
  memberId: string
  memberNumber: string | null
  fullName: string
  nickname: string | null
  score: number | null
  reviewerCount: number
  activityCount: number
  participationCount?: number
  reviewCount: number
  latestReviewAt: string | null
  sampleStatus: PeerScoreSampleStatus
}

export interface MemberPeerScoreDirectory {
  members: PeerScoreDirectoryMember[]
  total: number
  page: number
  pageSize: number
  sort: PeerScoreDirectorySort
  direction: PeerScoreDirectoryDirection
  sampleStatus: PeerScoreDirectoryStatus
  canViewMemberNumber: boolean
}

export type MemberPeerScoreDirectoryResult =
  | { status: "ready"; data: MemberPeerScoreDirectory }
  | { status: "unavailable" }
