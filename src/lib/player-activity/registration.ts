import { unstable_rethrow } from "next/navigation"
import { isRoundCapacityFull, type RoundRegistrationCapacity } from "@/lib/matching/registration-capacity"
import { participationRecordHref } from "@/lib/matching/participation-display"
import { roundHref } from "@/lib/matching/round-display"
import { getRoundSubmissionAccess } from "@/lib/matching/round-submission-access"
import { getSurveyWindowState } from "@/lib/matching/survey-window"
import { fetchPlayerRound, fetchSubmittedRoundIds } from "@/lib/queries/player-rounds"
import { effectiveRegistrationStatus } from "./selection"
import type { LargeActivityRegistrationStatus, LargeActivitySummary } from "./types"

type RegistrationActivity = Pick<LargeActivitySummary,
  "status" | "registrationRoundId" | "registrationUrl" | "registrationStatus" | "registrationDeadline"
>

type RegistrationDisplay = {
  source: "manual" | "round"
  status: LargeActivityRegistrationStatus | "full" | "registered" | "submitted"
  capacity?: RoundRegistrationCapacity
  href: string | null
  deadline: string | null
}

const CLOSED_ROUND: RegistrationDisplay = {
  source: "round",
  status: "closed",
  href: null,
  deadline: null,
}

const ROUND_WINDOW_STATUS = {
  draft: "closed",
  scheduled: "coming_soon",
  open: "open",
  expired: "ended",
  closed: "closed",
  matched: "ended",
} as const

export async function resolveLargeActivityRegistration(
  activity: RegistrationActivity,
  playerId: string,
  now: Date,
): Promise<RegistrationDisplay> {
  // The detail page disables the action even when the round cannot be read.
  return (await readLargeActivityRegistration(activity, playerId, now, "detail")) ?? CLOSED_ROUND
}

/** An unavailable round is not evidence that its signup deadline has passed. */
export async function readLargeActivityRegistration(
  activity: RegistrationActivity,
  playerId: string,
  now: Date,
  surface: "detail" | "badge",
): Promise<RegistrationDisplay | null> {
  if (!activity.registrationRoundId) {
    return {
      source: "manual",
      status: effectiveRegistrationStatus(activity, now),
      href: safeExternalUrl(activity.registrationUrl),
      deadline: activity.registrationDeadline,
    }
  }
  if (activity.status === "cancelled") return null

  try {
    const round = await fetchPlayerRound(activity.registrationRoundId)
    if (!round || round.deleted_at || round.is_test !== false || round.status === "draft"
      || (round.purpose !== "registration" && round.purpose !== "matching")) {
      return null
    }
    const access = await getRoundSubmissionAccess(round, playerId)
    if (!access.allowed) return null

    const window = getSurveyWindowState(round, now)
    if (window === "invalid") return null

    const capacity = round.capacity
    // The capacity RPC omits uncapped rounds. A participant's badge stays
    // personal after signup closes, without changing the detail page action.
    if (window === "open" || (surface === "badge" && window !== "scheduled")) {
      const registered = capacity?.isRegistered ?? (
        surface === "badge" && (await fetchSubmittedRoundIds(playerId, [round.id])).includes(round.id)
      )
      if (registered) return {
        source: "round", status: round.purpose === "registration" ? "registered" : "submitted",
        href: participationRecordHref(round.id), deadline: round.survey_end, capacity,
      }
    }
    if (window === "open" && isRoundCapacityFull(capacity)) return {
      source: "round", status: "full", href: null, deadline: round.survey_end, capacity,
    }
    return {
      source: "round",
      ...(window === "open" && capacity ? { capacity } : {}),
      status: ROUND_WINDOW_STATUS[window],
      href: window === "open" ? roundHref(round.id) : null,
      deadline: round.survey_end,
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error("[large-activity-registration] Failed to load the linked round", error)
    return null
  }
}

function safeExternalUrl(value: string | null) {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:" ? value : null
  } catch {
    return null
  }
}
