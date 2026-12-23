import { requireAdmin } from "@/lib/auth/admin"
import { activityReviewErrorCode, activityReviewRpc } from "@/lib/activity-reviews/queries"
import { isReviewUuid } from "@/lib/activity-reviews/validation"
import { mapAdminNotPlayedQueue, mapAdminSatisfaction, mapAdminSatisfactionOverview, mapSatisfactionState } from "./mappers"
import type { ActivitySatisfactionState, AdminActivitySatisfaction, AdminNotPlayedQueue, AdminSatisfactionOverviewRow, AdminSatisfactionResult, NotPlayedQueueFilter } from "./types"

// The page keeps working before the migration is applied and for anyone the
// reviews themselves would turn away: these cases simply show no card.
const QUIET = ["PEER_UNAVAILABLE", "PEER_AUTH_REQUIRED", "PEER_NOT_ELIGIBLE", "PEER_ROUND_NOT_FOUND"]

export async function fetchActivitySatisfaction(roundId: string): Promise<ActivitySatisfactionState | null> {
  if (!isReviewUuid(roundId)) return null
  try { return mapSatisfactionState(await activityReviewRpc("player_get_activity_satisfaction", { p_round_id: roundId })) }
  catch (error) {
    if (QUIET.includes(activityReviewErrorCode(error))) return null
    throw error
  }
}
export async function fetchAdminActivitySatisfaction(roundId: string): Promise<AdminActivitySatisfaction | null> {
  await requireAdmin()
  if (!isReviewUuid(roundId)) return null
  try { return mapAdminSatisfaction(await activityReviewRpc("admin_get_activity_satisfaction", { p_round_id: roundId })) }
  catch (error) {
    if (activityReviewErrorCode(error) === "PEER_UNAVAILABLE") return null
    throw error
  }
}

async function adminView<T>(rpc: string, args: Record<string, unknown> | undefined, map: (value: unknown) => T): Promise<AdminSatisfactionResult<T>> {
  await requireAdmin()
  try { return { status: "ready", data: map(await activityReviewRpc(rpc, args)) } }
  catch (error) {
    if (activityReviewErrorCode(error) === "PEER_UNAVAILABLE") return { status: "unavailable" }
    throw error
  }
}
export const NOT_PLAYED_QUEUE_PAGE_SIZE = 30
export function normalizeNotPlayedFilter(value: unknown): NotPlayedQueueFilter { return value === "all" ? "all" : "pending" }
export function normalizeNotPlayedPage(value: unknown) {
  const page = typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : 1
  return page >= 1 ? page : 1
}
/** Not-played declarations across every activity, the ones waiting for staff first. */
export function fetchAdminNotPlayedQueue(filter: NotPlayedQueueFilter, page: number): Promise<AdminSatisfactionResult<AdminNotPlayedQueue>> {
  return adminView("admin_list_activity_not_played", { p_status: filter, p_page: page, p_page_size: NOT_PLAYED_QUEUE_PAGE_SIZE }, mapAdminNotPlayedQueue)
}
export function fetchAdminSatisfactionOverview(): Promise<AdminSatisfactionResult<AdminSatisfactionOverviewRow[]>> {
  return adminView("admin_list_activity_satisfaction_overview", undefined, mapAdminSatisfactionOverview)
}
/** Sidebar badge. It must never break the admin layout, so every failure reads as zero. */
export async function fetchPendingNotPlayedCount(): Promise<number> {
  try {
    const value = await activityReviewRpc("admin_count_pending_activity_not_played")
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0
  } catch { return 0 }
}
