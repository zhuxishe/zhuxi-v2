import { requireAdmin } from "@/lib/auth/admin"
import { activityReviewErrorCode, activityReviewRpc } from "@/lib/activity-reviews/queries"
import { isReviewUuid } from "@/lib/activity-reviews/validation"
import { mapAdminSatisfaction, mapSatisfactionState } from "./mappers"
import type { ActivitySatisfactionState, AdminActivitySatisfaction } from "./types"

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
