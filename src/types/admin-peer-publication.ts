export type PeerPublicationMode = "auto" | "manual" | "paused"
export type PeerPublicationState = "locked" | "accumulating" | "published"

export interface PeerPublicationSummary {
  state: PeerPublicationState
  score: number | null
  mode: PeerPublicationMode
}

export interface PeerPublicationHistory {
  created_at: string
  actor: string
  reason: string
  note: string | null
  before_mode: PeerPublicationMode
  after_mode: PeerPublicationMode
  before_score: number | null
  after_score: number | null
}

export interface AdminPeerPublication extends PeerPublicationSummary {
  member_id: string
  manual_score: number | null
  auto_score: number | null
  published_at: string | null
  version: number
  history?: PeerPublicationHistory[]
}

export interface PeerPublicationChange {
  memberId: string
  mode: PeerPublicationMode
  score: number | null
  version: number
  reason: string
  note: string
}
