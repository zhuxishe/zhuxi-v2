"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/auth/admin"
import { activityReviewErrorCode, activityReviewRpc } from "@/lib/activity-reviews/queries"
import { validateNotPlayedDecision } from "@/lib/activity-satisfaction/validation"
import type { DecideNotPlayedInput } from "@/lib/activity-satisfaction/types"

/** Confirms or rejects one player's "we never met" declaration. No penalty is written. */
export async function decideActivityNotPlayedAction(input: DecideNotPlayedInput): Promise<{ success?: boolean; error?: string }> {
  await requireAdmin()
  const error = validateNotPlayedDecision(input)
  if (error) return { error }
  try {
    await activityReviewRpc("admin_decide_activity_not_played", {
      p_round_id: input.roundId, p_member_id: input.memberId, p_decision: input.decision,
      p_expected_version: input.expectedVersion, p_reason: input.reason.trim(),
    })
    // The sidebar count lives in the admin layout.
    revalidatePath("/admin", "layout")
    revalidatePath("/app", "layout")
    revalidatePath("/app/matching/survey")
    revalidatePath("/app/matches")
    revalidatePath(`/app/matches/rounds/${input.roundId}/reviews`)
    return { success: true }
  } catch (caught) { return { error: activityReviewErrorCode(caught) } }
}
