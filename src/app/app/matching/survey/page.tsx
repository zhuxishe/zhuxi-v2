import { requirePlayer } from "@/lib/auth/player"
import { fetchOpenRound, fetchLatestRound, fetchMySubmission } from "@/lib/queries/rounds"
import { getTranslations } from "next-intl/server"
import { SurveyForm } from "@/components/player/SurveyForm"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { getSurveyWindowState } from "@/lib/matching/survey-window"
import { fetchPlayerRound } from "@/lib/queries/player-rounds"
import { getRoundPurpose, normalizeRoundConfig } from "@/lib/matching/round-config"
import { participationRecordHref } from "@/lib/matching/participation-display"
import type { PlayerCapacityRound } from "@/lib/matching/registration-capacity"
import { isRoundCapacityFull } from "@/lib/matching/registration-capacity"
import { fetchMyMatchingReadiness } from "@/lib/matching/readiness-server"
import { getRoundSubmissionAccess } from "@/lib/matching/round-submission-access"
import { MatchingCompletionRetry } from "@/components/player/MatchingCompletionRetry"
import { MatchingProfileGate } from "@/components/player/MatchingProfileGate"
import { RegistrationReviewGate } from "@/components/player/RegistrationReviewGate"
import { fetchRegistrationReviewGate } from "@/lib/registration-review-gate/server"
import { fetchRoundActivityOrganizers } from "@/lib/queries/round-activity-organizers"

function BackLink({ label, href }: { label: string; href: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-sm text-muted-foreground mb-4 hover:text-foreground">
      <ArrowLeft className="size-4" /> {label}
    </Link>
  )
}

function StatusMessage({ text, hint }: { text: string; hint?: string }) {
  return (
    <div className="text-center py-20">
      <p className="text-muted-foreground">{text}</p>
      {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
    </div>
  )
}

export default async function SurveyPage({ searchParams }: { searchParams: Promise<{ round?: string; from?: string | string[] }> }) {
  const player = await requirePlayer()
  const params = await searchParams
  const t = await getTranslations("survey")
  const tErr = await getTranslations("errors")
  const tCommon = await getTranslations("error")
  function accessNotice(error: "roundParticipationNotAllowed" | "roundParticipationCheckFailed") {
    return <div className="px-4 py-6">
      <BackLink label={t("backToHome")} href="/app" />
      <p role="alert" className="rounded-2xl bg-card p-6 text-sm text-muted-foreground">{tErr(error)}</p>
      {error === "roundParticipationCheckFailed" && <div className="mt-4"><MatchingCompletionRetry label={tCommon("retry")} /></div>}
    </div>
  }
  let round: PlayerCapacityRound | null
  try { round = params.round ? await fetchPlayerRound(params.round) : await fetchOpenRound() }
  catch (error) {
    if (error instanceof Error && error.message === "roundParticipationCheckFailed") return accessNotice("roundParticipationCheckFailed")
    throw error
  }
  const state = round ? getSurveyWindowState(round) : null
  if (round && state === "open" && getRoundPurpose(round.purpose) !== "announcement") {
    const access = await getRoundSubmissionAccess(round, player.memberId)
    if (!access.allowed) return accessNotice(access.error)
  }
  const existing = round && (state === "open" || params.from === "participation")
    ? await fetchMySubmission(round.id, player.memberId) : null
  const fromParticipation = params.from === "participation" && Boolean(existing)
  const backHref = fromParticipation && round ? participationRecordHref(round.id) : "/app"
  const backLabel = t(fromParticipation ? "backToRecord" : "backToHome")

  if (!round || state !== "open") {
    const latest = round ?? (params.round ? null : await fetchLatestRound())
    let statusText = t("noRound")
    let statusHint = t("noRoundHint")

    if (latest) {
      const state = getSurveyWindowState(latest)
      if (state === "draft" || state === "scheduled") {
        statusText = t("roundDraft")
        statusHint = t("roundDraftHint")
      } else if (state !== "open") {
        statusText = t("roundClosed")
        statusHint = t("roundClosedHint")
      }
    }

    return (
      <div className="px-4 py-6">
        <BackLink label={backLabel} href={backHref} />
        <StatusMessage text={statusText} hint={statusHint} />
      </div>
    )
  }

  const full = isRoundCapacityFull(round.capacity) && (!existing || Boolean(existing.cancelled_at))
  if (!full && getRoundPurpose(round.purpose) === "matching") {
    let readiness
    try { readiness = await fetchMyMatchingReadiness() }
    catch {
      return <MatchingProfileGate roundId={round.id} fromParticipation={fromParticipation} backHref={backHref} missing={[]} failed />
    }
    if (readiness.missing.length) {
      return <MatchingProfileGate roundId={round.id} fromParticipation={fromParticipation} backHref={backHref} missing={readiness.missing} />
    }
  }

  // Editing an active registration is not a new signup. Rejoining a cancelled
  // registration is, and must use the same check as the first submission.
  if (!full && getRoundPurpose(round.purpose) !== "announcement" && (!existing || existing.cancelled_at)) {
    let reviewGate
    try {
      reviewGate = await fetchRegistrationReviewGate(round.id)
    } catch {
      return <RegistrationReviewGate roundId={round.id} fromParticipation={fromParticipation}
        backHref={backHref} blockers={[]} failed />
    }
    if (reviewGate.blockers.length) return <RegistrationReviewGate roundId={round.id} fromParticipation={fromParticipation}
      backHref={backHref} blockers={reviewGate.blockers} />
  }

  const organizerName = getRoundPurpose(round.purpose) === "announcement" ? null
    : (await fetchRoundActivityOrganizers([round.id])).get(round.id) ?? null
  return (
    <div className="px-4 py-6">
      <BackLink label={backLabel} href={backHref} />
      <SurveyForm
        key={`${round.id}:${existing?.updated_at ?? "new"}`}
        roundId={round.id}
        roundName={round.round_name}
        organizerName={organizerName}
        surveyStart={round.survey_start}
        surveyEnd={round.survey_end}
        initialNow={new Date().toISOString()}
        activityStart={round.activity_start}
        activityEnd={round.activity_end}
        purpose={getRoundPurpose(round.purpose)}
        config={normalizeRoundConfig(round.content_config)}
        configRevision={round.config_revision ?? 0}
        capacity={round.capacity}
        fromParticipation={fromParticipation}
        existing={existing ? {
          id: existing.id,
          updated_at: existing.updated_at,
          cancelled_at: existing.cancelled_at,
          cancelled_by_staff: existing.cancelled_by_staff,
          game_type_pref: existing.game_type_pref,
          gender_pref: existing.gender_pref,
          availability: existing.availability as Record<string, string[]>,
          interest_tags: existing.interest_tags ?? [],
          social_style: existing.social_style,
          message: existing.message,
          custom_answers: existing.custom_answers as Record<string, string | string[]> | undefined,
        } : null}
      />
    </div>
  )
}
