import { Check } from "lucide-react"
import { activitySatisfactionCopy } from "@/lib/activity-satisfaction/copy"

/** One-line replacement for the reviewed-count box on activities with a satisfaction card. */
export function ActivityReviewedLine({ count, locale }: { count: number; locale: string }) {
  const copy = activitySatisfactionCopy(locale)
  return <p className="flex flex-wrap items-center justify-between gap-x-3 px-1 text-xs leading-5">
    {count > 0 ? <span className="flex items-center gap-1.5 font-semibold text-primary"><Check className="size-3.5" aria-hidden="true" />{copy.reviewed(count)}</span>
      : <span className="font-medium text-muted-foreground">{copy.reviewedNone}</span>}
    <span className="text-muted-foreground">{copy.privacy}</span>
  </p>
}
