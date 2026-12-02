"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { requirePlayer } from "@/lib/auth/player"
import { surveySubmissionError } from "@/lib/matching/survey-window"
import { getRoundPurpose, normalizeRoundConfig } from "@/lib/matching/round-config"
import { validateSurveyAnswers } from "@/lib/matching/survey-answers"
import type { SurveyAnswers } from "@/types/matching-round"
import { registrationOperationError } from "@/lib/matching/registration-operation"
import { fetchMyMatchingReadiness } from "@/lib/matching/readiness-server"
import type { MatchingProfileKind } from "@/lib/matching/profile-readiness"
import { getRoundSubmissionAccess } from "@/lib/matching/round-submission-access"
import { fetchRegistrationReviewGate } from "@/lib/registration-review-gate/server"
import type { RegistrationReviewBlocker } from "@/lib/registration-review-gate/types"

interface SurveySubmissionResult {
  success?: true
  error?: string
  missingProfiles?: MatchingProfileKind[]
  reviewBlockers?: RegistrationReviewBlocker[]
}

async function registrationReviewError(roundId: string): Promise<SurveySubmissionResult | null> {
  try {
    const { blockers } = await fetchRegistrationReviewGate(roundId)
    return blockers.length ? { error: "registrationReviewRequired", reviewBlockers: blockers } : null
  } catch {
    return { error: "registrationReviewCheckFailed" }
  }
}

async function matchingProfileError() {
  try {
    const readiness = await fetchMyMatchingReadiness()
    if (readiness.missing.length > 0) {
      return { error: "matchingProfileIncomplete", missingProfiles: readiness.missing }
    }
    return null
  } catch (error) {
    console.error("[submitSurvey] profile readiness", error)
    return { error: "matchingProfileCheckFailed" }
  }
}

interface SubmitSurveyInput extends Omit<SurveyAnswers, "customAnswers"> {
  roundId: string
  submissionId?: string | null
  configRevision?: number
  customAnswers?: SurveyAnswers["customAnswers"]
  registrationIntent?: "create" | "update" | "rejoin"
  expectedUpdatedAt?: string | null
}

export async function submitSurvey(input: SubmitSurveyInput): Promise<SurveySubmissionResult> {
  const player = await requirePlayer()
  if (!input || typeof input.roundId !== "string") return { error: "invalidSurveyInput" }
  const supabase = await createClient()
  // Read the current window, configuration and participation scope before writing.
  const { data: round, error: roundErr } = await supabase.from("match_rounds").select("*").eq("id", input.roundId).single()
  if (roundErr || !round || round.deleted_at) {
    if (roundErr) console.error("[submitSurvey] round query", roundErr)
    return { error: "roundNotFound" }
  }
  const windowError = surveySubmissionError(round)
  if (windowError) return { error: windowError }
  if ((input.configRevision ?? 0) !== (round.config_revision ?? 0)) return { error: "surveyUpdated" }
  if (getRoundPurpose(round.purpose) === "announcement") return { error: "surveyReadOnly" }
  const access = await getRoundSubmissionAccess(round, player.memberId)
  if (!access.allowed) return { error: access.error }
  if (getRoundPurpose(round.purpose) === "matching") {
    const profileError = await matchingProfileError()
    if (profileError) return profileError
  }
  const validated = validateSurveyAnswers(input, getRoundPurpose(round.purpose), normalizeRoundConfig(round.content_config),
    round.activity_start, round.activity_end)
  if (!validated.data) return { error: validated.error }
  const answers = validated.data
  if ((input.submissionId != null && typeof input.submissionId !== "string")
    || (input.submissionId && !Object.hasOwn(input, "expectedUpdatedAt"))
    || (input.expectedUpdatedAt != null && (typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt))))) {
    return { error: "invalidSurveyInput" }
  }
  const registration = round.purpose === "registration"
  if ((input.registrationIntent !== undefined && !["create", "update", "rejoin"].includes(input.registrationIntent))
    || (input.registrationIntent && input.registrationIntent !== "create" && !Object.hasOwn(input, "expectedUpdatedAt"))
    || (!registration && input.registrationIntent === "rejoin" && !input.submissionId)) return { error: "invalidSurveyInput" }
  const rejoining = input.registrationIntent === "rejoin"
  const newRegistration = registration ? input.registrationIntent !== "update" : rejoining || !input.submissionId
  if (newRegistration) {
    const reviewError = await registrationReviewError(round.id)
    if (reviewError) return reviewError
  }
  const { error } = registration ? await supabase.rpc("manage_my_registration", {
    p_round_id: input.roundId, p_operation: input.registrationIntent ?? "create",
    p_expected_updated_at: input.expectedUpdatedAt ?? null,
    p_config_revision: input.configRevision ?? 0, p_custom_answers: answers.customAnswers,
  }) : await supabase.rpc(rejoining ? "rejoin_my_matching_submission" : "save_my_matching_submission", {
    p_round_id: input.roundId, p_submission_id: input.submissionId ?? null,
    p_expected_updated_at: input.expectedUpdatedAt ?? null, p_config_revision: input.configRevision ?? 0,
    p_answers: {
      game_type_pref: answers.gameTypePref, gender_pref: answers.genderPref,
      availability: answers.availability, interest_tags: answers.interestTags,
      social_style: answers.socialStyle, message: answers.message, custom_answers: answers.customAnswers,
    },
  })

  if (error) {
    if (error.message?.includes("ROUND_REGISTRATION_FULL")) return { error: "roundRegistrationFull" }
    if (error.message?.includes("ROUND_REGISTRATION_FROZEN")) return { error: "matchingRegistrationFrozen" }
    console.error("[submitSurvey] save", error)
    if (error.message?.includes("REGISTRATION_REVIEW_REQUIRED")) {
      // Re-read current obligations rather than trusting stale preflight data.
      // If the obligation cleared meanwhile, ask for a retry; this write failed.
      return await registrationReviewError(round.id) ?? { error: "registrationReviewCheckFailed" }
    }
    if (error.message === "TEST_ROUND_MEMBER_NOT_ALLOWED") {
      return { error: "roundParticipationNotAllowed" }
    }
    if (round.purpose !== "registration" && (error.message?.includes("MATCHING_SUBMISSION_CHANGED") || error.code === "23505")) {
      return { error: "surveyResponseChanged" }
    }
    if (error.message?.includes("MATCHING_PROFILE_INCOMPLETE")) {
      // The database enforces this too, including a profile change after our initial read.
      return await matchingProfileError() ?? { error: "matchingProfileCheckFailed" }
    }
    const registrationError = registrationOperationError(error)
    if (registrationError && registrationError !== "registrationCancelUnavailable") return { error: registrationError }
    // Explain admin closure or content changes which raced with the initial read.
    const { data: current, error: currentQueryError } = await supabase.from("match_rounds").select("*").eq("id", input.roundId).maybeSingle()
    if (current?.deleted_at || !current && !currentQueryError) return { error: "roundNotFound" }
    const currentError = current ? surveySubmissionError(current) : null
    if (currentError) return { error: currentError }
    if (current && (current.config_revision ?? 0) !== (input.configRevision ?? 0)) return { error: "surveyUpdated" }
    if (current?.purpose === "announcement") return { error: "surveyReadOnly" }
    if (registrationError === "registrationCancelUnavailable") return { error: "surveyClosed" }
    return { error: "saveFailed" }
  }
  revalidatePath("/app", "layout")
  revalidatePath("/app/matching/survey")
  revalidatePath("/app/matching")
  revalidatePath("/app/matches")
  revalidatePath("/admin/activity-reviews")
  revalidatePath(`/admin/matching/rounds/${input.roundId}`)
  return { success: true }
}
