"use client"

import { useRef, useState } from "react"
import { unstable_rethrow, useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { submitSurvey } from "@/app/app/matching/survey/actions"
import { localizeRoundText, normalizeRoundConfig } from "@/lib/matching/round-config"
import { validateSurveyAnswers } from "@/lib/matching/survey-answers"
import { surveySubmissionError } from "@/lib/matching/survey-window"
import { useSurveyWindow } from "@/lib/matching/use-survey-window"
import { registrationAnswersChanged } from "@/lib/matching/registration-answers"
import type { RoundContentConfig, RoundPurpose, SurveyAnswers } from "@/types/matching-round"
import { useRoundCapacity } from "@/lib/matching/use-round-capacity"
import { isRoundCapacityFull, type RoundRegistrationCapacity } from "@/lib/matching/registration-capacity"
import { RoundCapacitySummary } from "./RoundCapacitySummary"
import { RoundDetails } from "./RoundDetails"
import { RoundFormFields } from "./RoundFormFields"
import { SurveyActionBar } from "./SurveyActionBar"
import { CancelRegistrationButton } from "./CancelRegistrationButton"
import { MatchingProfileDialog } from "./MatchingProfileDialog"
import { type MatchingProfileKind } from "@/lib/matching/profile-readiness"
import { buildMatchingCompletionHref } from "@/lib/matching/completion-flow"
import { RegistrationReviewDialog } from "./RegistrationReviewDialog"
import { checkMatchingEntry } from "@/app/app/matching/survey/profile-actions"
import { registrationReviewCopy } from "@/lib/registration-review-gate/copy"
import type { RegistrationReviewBlocker } from "@/lib/registration-review-gate/types"

interface Props {
  roundId: string
  roundName: string
  organizerName?: string | null
  surveyStart: string
  surveyEnd: string
  initialNow: string
  activityStart: string
  activityEnd: string
  purpose?: RoundPurpose
  config?: RoundContentConfig
  capacity?: RoundRegistrationCapacity
  configRevision?: number
  fromParticipation?: boolean
  existing?: {
    id?: string
    updated_at?: string | null
    cancelled_at?: string | null
    cancelled_by_staff?: boolean
    game_type_pref: string
    gender_pref: string
    availability: Record<string, string[]>
    interest_tags: string[]
    social_style: string | null
    message: string | null
    custom_answers?: Record<string, string | string[]>
  } | null
}

export function SurveyForm({ roundId, roundName, organizerName, surveyStart, surveyEnd, initialNow, activityStart, activityEnd,
  existing, capacity: initialCapacity, purpose = "matching", config = normalizeRoundConfig(undefined), configRevision = 0, fromParticipation = false }: Props) {
  const router = useRouter()
  const locale = useLocale()
  const t = useTranslations("survey")
  const capT = useTranslations("roundCapacity")
  const tErr = useTranslations("errors")
  const [value, setValue] = useState<SurveyAnswers>({
    gameTypePref: existing?.game_type_pref ?? "都可以", genderPref: existing?.gender_pref ?? "都可以",
    availability: existing?.availability ?? {}, interestTags: existing?.interest_tags ?? [],
    socialStyle: existing?.social_style ?? null, message: existing?.message ?? null, customAnswers: existing?.custom_answers ?? {},
  })
  const [submitting, setSubmitting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [serverClosed, setServerClosed] = useState(false)
  const [missingProfiles, setMissingProfiles] = useState<MatchingProfileKind[] | null>(null)
  const [participationDenied, setParticipationDenied] = useState(false)
  const [reviewCheck, setReviewCheck] = useState<{ blockers: RegistrationReviewBlocker[]; failed: boolean } | null>(null)
  const [reviewChecking, setReviewChecking] = useState(false)
  const inFlight = useRef(false)
  const reviewInFlight = useRef(false)
  const window = { status: "open", survey_start: surveyStart, survey_end: surveyEnd }
  const windowState = useSurveyWindow(window, initialNow)
  const { capacity, rejectedFull, setRejectedFull } = useRoundCapacity(roundId, initialCapacity, windowState === "open" && purpose !== "announcement")
  const full = windowState === "open" && (!existing || Boolean(existing.cancelled_at)) && (rejectedFull || isRoundCapacityFull(capacity))
  const unavailable = windowState !== "open" || serverClosed
  const blocked = unavailable || missingProfiles !== null || participationDenied || reviewCheck !== null
  const needsTime = purpose === "matching" && !Object.values(value.availability).some((slots) => slots.length > 0)
  const registered = purpose === "registration" && Boolean(existing) && !existing?.cancelled_at
  const unchanged = registered && !registrationAnswersChanged(config.questions, existing?.custom_answers ?? {}, value.customAnswers)

  async function retryReviewCheck() {
    if (reviewInFlight.current) return
    reviewInFlight.current = true
    setReviewChecking(true)
    try {
      const result = await checkMatchingEntry(roundId)
      if (result.state === "reviews_required") setReviewCheck({ blockers: result.blockers, failed: false })
      else if (result.state === "continue") { setReviewCheck(null); setError(null) }
      else if (result.state === "incomplete") { setReviewCheck(null); setMissingProfiles(result.missing) }
      else setReviewCheck({ blockers: [], failed: true })
    } catch (error) {
      unstable_rethrow(error)
      setReviewCheck({ blockers: [], failed: true })
    } finally { reviewInFlight.current = false; setReviewChecking(false) }
  }

  async function handleSubmit() {
    if (inFlight.current || cancelling || blocked || full || unchanged || purpose === "announcement") return
    const windowError = surveySubmissionError(window)
    if (windowError) { setServerClosed(true); setError(tErr(windowError)); return }
    const validated = validateSurveyAnswers(value, purpose, config, activityStart, activityEnd)
    if (!validated.data) { setError(tErr(validated.error)); return }
    inFlight.current = true
    setSubmitting(true)
    setError(null)
    try {
      const res = await submitSurvey({ roundId, configRevision, ...validated.data,
        ...(purpose === "registration" ? { registrationIntent: existing ? existing.cancelled_at ? "rejoin" : "update" : "create",
          expectedUpdatedAt: existing?.updated_at ?? null } : {
          submissionId: existing?.id ?? null, expectedUpdatedAt: existing?.updated_at ?? null,
          ...(existing?.cancelled_at ? { registrationIntent: "rejoin" as const } : {}),
        }),
      })
      if (res.error) {
        if (res.error === "roundRegistrationFull") { setRejectedFull(true); return }
        if (res.error === "registrationReviewRequired" || res.error === "registrationReviewCheckFailed") {
          const blockers = res.reviewBlockers ?? []
          setReviewCheck({ blockers, failed: res.error === "registrationReviewCheckFailed" || blockers.length === 0 })
          const copy = registrationReviewCopy(locale)
          setError(res.error === "registrationReviewRequired" && blockers.length > 0 ? copy.title : copy.failed)
          return
        }
        if (res.error === "roundParticipationNotAllowed") setParticipationDenied(true)
        if (res.error === "matchingProfileIncomplete" && "missingProfiles" in res) setMissingProfiles(res.missingProfiles ?? [])
        if (["surveyExpired", "surveyClosed", "surveyNotStarted", "roundNotFound", "surveyUpdated", "surveyReadOnly", "registrationChanged", "matchingRegistrationFrozen"].includes(res.error)) setServerClosed(true)
        setError(tErr.has(res.error) ? tErr(res.error) : res.error)
        return
      }
      router.push(`/app/matching/survey/success?roundId=${encodeURIComponent(roundId)}${fromParticipation ? "&from=participation" : ""}`)
    } catch (error) {
      unstable_rethrow(error)
      setError(tErr("networkError"))
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6 pb-4">
      <RegistrationReviewDialog open={reviewCheck !== null} roundId={roundId} fromParticipation={fromParticipation}
        blockers={reviewCheck?.blockers ?? []} failed={reviewCheck?.failed} busy={reviewChecking}
        onCancel={() => setReviewCheck(null)} onRetry={() => retryReviewCheck()} />
      <MatchingProfileDialog open={missingProfiles !== null} missing={missingProfiles ?? []}
        onCancel={() => setMissingProfiles(null)}
        onRetry={() => router.refresh()}
        onComplete={() => router.push(buildMatchingCompletionHref({ roundId, fromParticipation }))} />
      <RoundDetails roundName={roundName} organizerName={organizerName} purpose={purpose} config={config} surveyEnd={surveyEnd} full={full} showFormHeading={!registered} />
      {existing?.cancelled_at && <p role="status" className="rounded-xl border bg-muted/30 px-4 py-3 text-sm">{t(existing.cancelled_by_staff ? "registration.staffCancelledAnswers" : "registration.cancelledAnswers")}</p>}
      {purpose !== "announcement" && <>
        <fieldset disabled={blocked || submitting || cancelling} className="space-y-6 disabled:opacity-70">
          <RoundFormFields purpose={purpose} config={config} activityStart={activityStart} activityEnd={activityEnd}
            value={value} onChange={setValue} registered={registered} full={full} />
        </fieldset>
        <SurveyActionBar onSubmit={handleSubmit} disabled={blocked || full || submitting || cancelling || needsTime || unchanged} submitting={submitting}
          hideSubmit={registered && config.questions.length === 0}
          capacitySummary={capacity && (!rejectedFull || isRoundCapacityFull(capacity)) && <RoundCapacitySummary capacity={capacity} />}
          error={error} notice={unavailable ? t("unavailableWhileFilling") : undefined}
          hint={!full && !blocked && needsTime ? t("noTimeSlotHint") : undefined}
          label={submitting ? t("submitting") : full ? capT("fullButton") : existing?.cancelled_at ? t("registration.rejoin") : existing ? t(purpose === "registration" ? "registration.update" : "update")
            : localizeRoundText(config.labels.submit, locale, t(purpose === "registration" ? "registration.submit" : "submit"))}>
          {purpose === "registration" && existing && !existing.cancelled_at && <CancelRegistrationButton
            roundId={roundId} roundName={roundName} expectedUpdatedAt={existing.updated_at ?? null}
            limited={Boolean(capacity)} disabled={blocked || submitting} returnToRecord onBusyChange={setCancelling} />}
        </SurveyActionBar>
      </>}
    </div>
  )
}
