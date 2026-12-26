import { requireSuperAdmin } from "@/lib/auth/admin"
import { isReviewUuid } from "@/lib/activity-reviews/validation"
import { isPublicationMode, isPublicationScore } from "@/lib/member-master/peer-publication"
import { createClient } from "@/lib/supabase/server"
import type { AdminPeerPublication, PeerPublicationHistory, PeerPublicationSummary } from "@/types/admin-peer-publication"

const INVALID = "合拍分发布信息无效"

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(INVALID)
  return value as Record<string, unknown>
}

function nullableScore(value: unknown): number | null {
  if (value !== null && !isPublicationScore(value)) throw new Error(INVALID)
  return value
}

function timestamp(value: unknown): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error(INVALID)
  return value
}

function historyItem(value: unknown): PeerPublicationHistory {
  const row = record(value)
  if (!isPublicationMode(row.before_mode) || !isPublicationMode(row.after_mode)
    || typeof row.actor !== "string" || typeof row.reason !== "string"
    || (row.note !== null && typeof row.note !== "string")) throw new Error(INVALID)
  return {
    created_at: timestamp(row.created_at), actor: row.actor, reason: row.reason, note: row.note,
    before_mode: row.before_mode, after_mode: row.after_mode,
    before_score: nullableScore(row.before_score), after_score: nullableScore(row.after_score),
  }
}

export function normalizePublicationSummary(value: unknown): PeerPublicationSummary {
  const { state, score, mode } = record(value)
  if (!isPublicationMode(mode) || (state !== "locked" && state !== "accumulating" && state !== "published")
    || (state === "published") !== (score !== null) || (mode === "paused" && state === "published")) throw new Error(INVALID)
  return { state, mode, score: nullableScore(score) }
}

export function normalizeAdminPeerPublication(value: unknown, memberId: string): AdminPeerPublication {
  const row = record(value)
  if (row.member_id !== memberId || typeof row.version !== "number" || !Number.isSafeInteger(row.version)
    || row.version < 0 || !Array.isArray(row.history)) throw new Error(INVALID)
  return {
    ...normalizePublicationSummary(row), member_id: memberId, version: row.version,
    auto_score: nullableScore(row.auto_score), manual_score: nullableScore(row.manual_score),
    published_at: row.published_at === null ? null : timestamp(row.published_at),
    history: row.history.map(historyItem),
  }
}

export async function fetchAdminPeerPublication(memberId: string): Promise<AdminPeerPublication | null> {
  await requireSuperAdmin()
  if (!isReviewUuid(memberId)) return null
  const db = await createClient() as unknown as {
    rpc(name: string, args: { p_member_ids: string[] }): PromiseLike<{ data: unknown; error: unknown }>
  }
  const { data, error } = await db.rpc("admin_peer_publications", { p_member_ids: [memberId] })
  if (error || !Array.isArray(data) || data.length !== 1) return null
  return normalizeAdminPeerPublication(data[0], memberId)
}
