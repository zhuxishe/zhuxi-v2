import Link from "next/link"
import { Search } from "lucide-react"
import type { ActivityReviewCopy } from "@/lib/activity-reviews/copy"
import type { RegistrationReturnContext } from "@/lib/registration-review-gate/navigation"

export function ActivityReviewSearchForm({ baseHref, clearHref, search, registrationReturn, copy }: {
  baseHref: string; clearHref: string; search: string; registrationReturn: RegistrationReturnContext | null; copy: ActivityReviewCopy
}) {
  return <form action={baseHref} method="get" className="space-y-2" role="search">
    {registrationReturn && <input type="hidden" name="returnRound" value={registrationReturn.roundId} />}
    {registrationReturn?.fromParticipation && <input type="hidden" name="from" value="participation" />}
    <label htmlFor="activity-review-search" className="sr-only">{copy.search}</label>
    <div className="flex gap-2"><div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground" aria-hidden="true" /><input id="activity-review-search" name="search" defaultValue={search} maxLength={80} placeholder={copy.searchPlaceholder} className="min-h-11 w-full rounded-xl border border-border bg-card py-2.5 pl-9 pr-3 text-sm outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20" /></div><button type="submit" className="min-h-11 shrink-0 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">{copy.searchButton}</button></div>
    {search && <Link href={clearHref} className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline underline-offset-4">{copy.clear}</Link>}
  </form>
}
