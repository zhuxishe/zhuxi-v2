import Link from "next/link"
import { ChevronLeft, ChevronRight, Users } from "lucide-react"
import { activityReviewCopy } from "@/lib/activity-reviews/copy"
import type { ActivityReviewContext, ActivityReviewParticipant } from "@/lib/activity-reviews/types"
import type { RegistrationReturnContext } from "@/lib/registration-review-gate/navigation"
import { ActivityReviewGroupParticipants } from "./ActivityReviewGroupParticipants"
import { ActivityReviewParticipantCards } from "./ActivityReviewParticipantCards"
import { ActivityReviewSearchForm } from "./ActivityReviewSearchForm"

export function ActivityReviewParticipants({ context, participants, selectedId, disabled, locale, registrationReturn, onSelect }: {
  context: ActivityReviewContext; participants: ActivityReviewParticipant[]; selectedId: string | null; disabled: boolean
  locale: string; registrationReturn: RegistrationReturnContext | null; onSelect: (memberId: string) => void
}) {
  const copy = activityReviewCopy(locale)
  // Set only for a player in a published matching group. An old search link
  // without a match keeps the search view instead of claiming nobody is left.
  const groupSize = context.search && !participants.length ? null : context.groupSize
  const baseHref = `/app/matches/rounds/${encodeURIComponent(context.roundId)}/reviews`
  const pages = Math.max(1, Math.ceil(context.total / context.pageSize))
  const returnQuery = new URLSearchParams()
  if (registrationReturn) {
    returnQuery.set("returnRound", registrationReturn.roundId)
    if (registrationReturn.fromParticipation) returnQuery.set("from", "participation")
  }
  const clearHref = returnQuery.size ? `${baseHref}?${returnQuery}` : baseHref
  function pageHref(page: number) {
    const params = new URLSearchParams({ page: String(page) })
    if (context.search) params.set("search", context.search)
    for (const [key, value] of returnQuery) params.set(key, value)
    return `${baseHref}?${params}`
  }
  return <div className="space-y-3">
    {groupSize ? <>
      {context.search && <Link href={clearHref} className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline underline-offset-4">{copy.clear}</Link>}
      <ActivityReviewGroupParticipants participants={participants} groupSize={groupSize} selectedId={selectedId} disabled={disabled} locale={locale} copy={copy} onSelect={onSelect} />
    </> : <section aria-labelledby="activity-review-participants" className="space-y-3">
      <div className="flex items-center justify-between gap-2"><h2 id="activity-review-participants" className="text-base font-semibold">{copy.select}</h2><span className="text-xs text-muted-foreground">{copy.participants(context.participantCount)}</span></div>
      <ActivityReviewSearchForm baseHref={baseHref} clearHref={clearHref} search={context.search} registrationReturn={registrationReturn} copy={copy} />
      {participants.length ? <ActivityReviewParticipantCards participants={participants} selectedId={selectedId} disabled={disabled} copy={copy} onSelect={onSelect} />
        : <div className="space-y-2 rounded-xl border border-dashed border-border p-5 text-center"><Users className="mx-auto size-5 text-primary/60" aria-hidden="true" /><p className="text-sm font-medium">{copy.empty}</p><p className="text-xs leading-5 text-muted-foreground">{copy.emptyHint}</p></div>}
    </section>}
    {pages > 1 && <nav aria-label={copy.select} className="flex items-center justify-between gap-2 pt-1">
      {context.page > 1 ? <Link href={pageHref(context.page - 1)} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-medium text-primary"><ChevronLeft className="size-4" aria-hidden="true" />{copy.previous}</Link> : <span />}
      <span className="text-[11px] tabular-nums text-muted-foreground">{copy.page(context.page, pages)}</span>
      {context.page < pages ? <Link href={pageHref(context.page + 1)} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-medium text-primary">{copy.next}<ChevronRight className="size-4" aria-hidden="true" /></Link> : <span />}
    </nav>}
  </div>
}
