"use server"

import { revalidatePath } from "next/cache"
import { requirePlayer } from "@/lib/auth/player"
import { activityReviewErrorCode, activityReviewRpc } from "@/lib/activity-reviews/queries"
import { mapSatisfactionState } from "@/lib/activity-satisfaction/mappers"
import { validateNotPlayed, validateSatisfaction } from "@/lib/activity-satisfaction/validation"
import type { DeclareNotPlayedInput, SatisfactionActionResult, SaveSatisfactionInput } from "@/lib/activity-satisfaction/types"

async function write(roundId: string, rpc: string, args: Record<string, unknown>, gateChanged: boolean): Promise<SatisfactionActionResult> {
  try {
    const state = mapSatisfactionState(await activityReviewRpc(rpc, args))
    revalidatePath(`/app/matches/rounds/${roundId}/reviews`)
    revalidatePath("/admin/activity-reviews")
    // A not-played declaration can lift or restore the review debt and the home reminder.
    if (gateChanged) {
      revalidatePath("/app", "layout")
      revalidatePath("/app/matching/survey")
      revalidatePath("/app/matches")
    }
    return state ? { success: true, state } : { error: "PEER_SATISFACTION_UNAVAILABLE" }
  } catch (error) { return { error: activityReviewErrorCode(error) } }
}

export async function saveActivitySatisfactionAction(input: SaveSatisfactionInput & { replacesNotPlayed?: boolean }): Promise<SatisfactionActionResult> {
  await requirePlayer()
  const error = validateSatisfaction(input)
  if (error) return { error }
  return write(input.roundId, "player_save_activity_satisfaction", {
    p_round_id: input.roundId, p_stars: input.stars, p_tags: input.tags, p_note: input.note.trim(), p_expected_version: input.expectedVersion,
  }, input.replacesNotPlayed === true)
}

export async function declareActivityNotPlayedAction(input: DeclareNotPlayedInput): Promise<SatisfactionActionResult> {
  await requirePlayer()
  const error = validateNotPlayed(input)
  if (error) return { error }
  return write(input.roundId, "player_declare_activity_not_played", {
    p_round_id: input.roundId, p_reason: input.reason, p_note: input.note.trim(), p_member_ids: input.memberIds, p_expected_version: input.expectedVersion,
  }, true)
}
