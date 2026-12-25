"use client"

import Link from "next/link"
import { useState } from "react"
import { ArrowLeft, Check } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { activityReviewCopy, activityReviewV2Copy } from "@/lib/activity-reviews/copy"
import { requiredCommentCopy } from "@/lib/activity-reviews/comment"
import { groupReviewCopy } from "@/lib/activity-reviews/group-copy"
import type { ActivityReviewActionResult, ActivityReviewContext, ActivityNoMatchRequest as NoMatchRequest } from "@/lib/activity-reviews/types"
import { ActivityNoMatchRequest } from "./ActivityNoMatchRequest"
import { ActivityReviewEditor, formatActivityReviewTime, type ActivityReviewAction, type ActivityReviewDraft } from "./ActivityReviewEditor"
import { ActivityReviewHistory } from "./ActivityReviewHistory"
import { ActivityReviewParticipants } from "./ActivityReviewParticipants"
import { ReviewRegistrationReturn } from "@/components/player/ReviewRegistrationReturn"
import type { RegistrationReturnContext } from "@/lib/registration-review-gate/navigation"
import type { ActivitySatisfactionState } from "@/lib/activity-satisfaction/types"
import { ActivitySatisfactionCard } from "./ActivitySatisfactionCard"
import { ActivityReviewedLine } from "./ActivityReviewedLine"

export function ActivityReviewPageContent({ context, locale, action, initialSelectedMemberId = null, registrationReturn = null, satisfaction = null }: {
  context: ActivityReviewContext; locale: string; action?: ActivityReviewAction; initialSelectedMemberId?: string | null
  registrationReturn?: RegistrationReturnContext | null
  /** Present only for activities that collect a satisfaction rating. */
  satisfaction?: ActivitySatisfactionState | null
}) {
  const copy = activityReviewCopy(locale)
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedMemberId)
  const [updates, setUpdates] = useState<Record<string, ActivityReviewActionResult>>({})
  const [drafts, setDrafts] = useState<Record<string, ActivityReviewDraft>>({})
  const [editorBusy, setEditorBusy] = useState(false)
  const [historySelection, setHistorySelection] = useState<{ memberId: string; kind: "review" | "report" } | null>(null)
  const [historySuccess, setHistorySuccess] = useState<string | null>(null)
  const [requestUpdates, setRequestUpdates] = useState<Record<string, NoMatchRequest>>({})
  const isV2 = (context.policyVersion ?? context.settings.policyVersion) === "unified_v2"
  const commentMinLength = context.settings.commentMinLength ?? 0
  const v2copy = activityReviewV2Copy(locale)
  const chooseCopy = context.groupSize ? groupReviewCopy(locale, context.groupSize) : copy
  const requests = new Map((context.ownNoMatchRequests ?? []).map(request => [request.targetMemberId, request]))
  for (const request of Object.values(requestUpdates)) {
    const current = requests.get(request.targetMemberId)
    // A refresh may contain a moderation update or newly masked identity.
    // Local success only fills a not-yet-refreshed record; it never restores a
    // name removed by the authoritative response.
    if (!current) requests.set(request.targetMemberId, request)
    else if (current.version < request.version) requests.set(request.targetMemberId, { ...request, targetName: current.targetName, targetNickname: current.targetNickname })
  }
  const participants = context.participants.map((participant) => ({ ...participant, review: updates[participant.memberId]?.review ?? participant.review, report: updates[participant.memberId]?.report ?? participant.report }))
  const selected = participants.find((participant) => participant.memberId === selectedId)
  const ownReviews = new Map((context.ownReviews ?? context.participants.flatMap((participant) => participant.review ? [participant.review] : [])).map((review) => [review.revieweeId, review]))
  const ownReports = new Map((context.ownReports ?? context.participants.flatMap((participant) => participant.report ? [participant.report] : [])).map((report) => [report.revieweeId, report]))
  for (const [memberId, result] of Object.entries(updates)) {
    if (result.review) ownReviews.set(memberId, result.review)
    if (result.report) ownReports.set(memberId, result.report)
  }
  const canReview = context.canReview && (!context.lateReview || ownReviews.size === 0)
  const targetById = new Map(context.participants.map((participant) => [participant.memberId, { memberId: participant.memberId, fullName: participant.fullName, nickname: participant.nickname, canReview, canReport: context.canReport }]))
  for (const target of context.historyTargets ?? []) targetById.set(target.memberId, target)
  const historyTargets = context.eligible ? [...targetById.values()].map((target) => ({ ...target, canReview: target.canReview && canReview, canReport: target.canReport && context.canReport })) : []
  const historyTarget = historyTargets.find((target) => target.memberId === historySelection?.memberId)
  const historyParticipant = historyTarget ? { ...historyTarget, review: ownReviews.get(historyTarget.memberId) ?? null, report: ownReports.get(historyTarget.memberId) ?? null } : null
  const originalReviews = new Set((context.ownReviews ?? context.participants.flatMap((participant) => participant.review ? [participant.review] : [])).map((review) => review.revieweeId))
  const reviewedCount = context.reviewedCount + Object.entries(updates).filter(([memberId, result]) => result.review && !originalReviews.has(memberId)).length
  function selectParticipant(memberId: string) {
    if (editorBusy) return
    setSelectedId(memberId)
    requestAnimationFrame(() => {
      document.getElementById("activity-review-editor")?.scrollIntoView({ behavior: "smooth", block: "start" })
      document.getElementById("activity-review-editor-title")?.focus({ preventScroll: true })
    })
  }
  function saveResult(memberId: string, result: ActivityReviewActionResult) {
    setUpdates((previous) => ({ ...previous, [memberId]: { ...previous[memberId], ...(result.review ? { review: result.review } : {}), ...(result.report ? { report: result.report } : {}) } }))
    setDrafts((previous) => {
      const draft = previous[memberId]
      if (!draft) return previous
      return { ...previous, [memberId]: { ...draft, ...(result.review ? { score: result.review.score, comment: result.review.comment } : {}), ...(result.report ? { category: result.report.category, detail: result.report.detail, supplement: "" } : {}) } }
    })
  }
  function editHistory(memberId: string, kind: "review" | "report") {
    if (editorBusy) return
    const target = historyTargets.find((item) => item.memberId === memberId)
    if (!target || (kind === "review" ? !target.canReview || !ownReviews.get(memberId)?.valid : !target.canReport || !ownReports.has(memberId))) return
    setHistorySuccess(null)
    setHistorySelection({ memberId, kind })
  }
  function closeHistory() {
    if (!editorBusy) setHistorySelection(null)
  }

  return <div className="mx-auto max-w-2xl space-y-5 px-4 pb-8 pt-3">
    <Link href="/app/matches#participation" className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><ArrowLeft className="size-4" aria-hidden="true" />{copy.back}</Link>
    <header className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-primary">{copy.title}</p><span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${canReview ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{context.lateReview ? canReview ? copy.lateStatus : copy.lateComplete : copy.state[context.status]}</span></div>
      <h1 className="heading-display break-words text-2xl font-semibold leading-8">{context.title || copy.title}</h1>
      <div className="space-y-1 text-xs leading-5 text-muted-foreground">
        {context.opensAt && <p>{copy.opensAt} · {formatActivityReviewTime(context.opensAt, locale)}</p>}
        {context.closesAt && <p>{copy.closesAt} · {formatActivityReviewTime(context.closesAt, locale)}</p>}
      </div>
    </header>
    <ReviewRegistrationReturn context={registrationReturn} locale={locale} completed={reviewedCount > 0} busy={editorBusy} />
    {satisfaction ? <>
      <ActivitySatisfactionCard roundId={context.roundId} initial={satisfaction} locale={locale} />
      <ActivityReviewedLine count={reviewedCount} locale={locale} />
    </> : <div className="rounded-2xl border border-primary/10 bg-primary/5 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-primary"><Check className="size-4" aria-hidden="true" />{copy.reviewed(reviewedCount)}</p>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">{copy.privacy}</p>
    </div>}
    {!context.eligible || context.status === "unavailable" ? <p role="status" className="rounded-2xl border border-dashed border-border p-5 text-sm leading-6 text-muted-foreground">{copy.unavailableHint}</p> : <>
      {context.lateReview ? <p role="status" className="rounded-xl bg-primary/5 p-3 text-xs leading-5 text-muted-foreground">{canReview ? commentMinLength > 0 ? requiredCommentCopy(locale, commentMinLength).lateHint : copy.lateHint : copy.lateSavedHint}</p>
        : !canReview && <p role="status" className="rounded-xl bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">{copy.closedHint}</p>}
      <ActivityReviewParticipants context={context} participants={participants} selectedId={selectedId} disabled={editorBusy} locale={locale} registrationReturn={registrationReturn} onSelect={selectParticipant} />
      {!historySelection && (selected ? <ActivityReviewEditor key={selected.memberId} roundId={context.roundId} participant={selected} canReview={canReview} canReport={context.canReport} lateReview={context.lateReview} reviewSystem={context.reviewSystem ?? context.settings.reviewSystem} policyVersion={context.policyVersion ?? context.settings.policyVersion} commentMinLength={commentMinLength} locale={locale} action={action}
        draft={drafts[selected.memberId]} onDraftChange={(draft) => setDrafts((previous) => ({ ...previous, [selected.memberId]: draft }))} onBusyChange={setEditorBusy}
        onSaved={(result) => saveResult(selected.memberId, result)} />
        : participants.length > 0 && <div className="space-y-2 rounded-2xl border border-dashed border-border bg-muted/20 p-5 text-center"><p className="text-sm font-medium">{chooseCopy.choose}</p><p className="text-xs leading-5 text-muted-foreground">{chooseCopy.chooseHint}</p></div>)}
      {isV2 && selected && <ActivityNoMatchRequest key={`no-match:${selected.memberId}`} roundId={context.roundId} targetMemberId={selected.memberId} targetName={selected.fullName || copy.unnamed} existing={requests.get(selected.memberId)} canRequest={context.canRequestNoMatch === true} locale={locale} onSaved={request => setRequestUpdates(previous => ({ ...previous, [request.targetMemberId]: request }))} />}
    </>}
    {historySuccess && <p role="status" className="rounded-xl bg-primary/7 px-4 py-3 text-sm text-primary">{historySuccess}</p>}
    <ActivityReviewHistory reviews={[...ownReviews.values()]} reports={[...ownReports.values()]} targets={historyTargets} locale={locale} open={!context.eligible} busy={editorBusy} onEdit={editHistory} />
    {isV2 && requests.size > 0 && <details className="rounded-2xl border border-border bg-card p-4"><summary className="min-h-8 cursor-pointer text-sm font-semibold">{v2copy.history}（{requests.size}）</summary><div className="mt-3 space-y-3">{[...requests.values()].map(request => <article key={request.id} className="rounded-xl bg-muted/30 p-3"><p className="text-sm font-medium">{context.eligible ? targetById.get(request.targetMemberId)?.fullName || request.targetName || copy.historyUnavailable : copy.historyUnavailable} · {v2copy[request.status]}</p>{request.reason && <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5">{request.reason}</p>}<p className="mt-1 text-xs text-muted-foreground">{formatActivityReviewTime(request.updatedAt, locale)}</p></article>)}</div></details>}
    <Dialog open={Boolean(historySelection && historyParticipant)} onOpenChange={(open) => { if (!open) closeHistory() }}>
      <DialogContent showCloseButton={false} className="max-h-[85dvh] overflow-y-auto rounded-2xl p-5 sm:max-w-lg">
        <DialogTitle className="text-base font-semibold">{historySelection?.kind === "review" ? copy.editReview : historyParticipant?.report?.status === "pending" ? copy.editReport : copy.reportCorrect}</DialogTitle>
        <DialogDescription className="break-words text-sm">{historyParticipant?.fullName || copy.historyUnavailable}{historyParticipant?.nickname ? ` · ${historyParticipant.nickname}` : ""}</DialogDescription>
        {historySelection && historyParticipant && <ActivityReviewEditor key={`${historySelection.memberId}:${historySelection.kind}`} roundId={context.roundId} participant={historyParticipant}
          canReview={historyTarget?.canReview ?? false} canReport={historyTarget?.canReport ?? false} reviewSystem={context.reviewSystem ?? context.settings.reviewSystem} policyVersion={context.policyVersion ?? context.settings.policyVersion} commentMinLength={commentMinLength} locale={locale} action={action} mode={historySelection.kind} onBusyChange={setEditorBusy} onCancel={closeHistory}
          onSaved={(result) => {
            saveResult(historySelection.memberId, result)
            setHistorySuccess(result.report ? !historyParticipant.report ? copy.reportSubmitted : historyParticipant.report.status === "pending" ? copy.reportUpdated : copy.reportSupplementSaved : copy.updated)
            // A report-only save must leave an unsaved score/comment available.
            if (historySelection.kind === "review" && !result.review && result.report) return
            setHistorySelection(null)
          }} />}
      </DialogContent>
    </Dialog>
  </div>
}
