import { Users } from "lucide-react"
import type { ActivityReviewCopy } from "@/lib/activity-reviews/copy"
import { groupReviewCopy } from "@/lib/activity-reviews/group-copy"
import type { ActivityReviewParticipant } from "@/lib/activity-reviews/types"
import { ActivityReviewParticipantCards } from "./ActivityReviewParticipantCards"

/** Matching activities: the player's own group first, then attendees added by staff. */
export function ActivityReviewGroupParticipants({ participants, groupSize, selectedId, disabled, locale, copy, onSelect }: {
  participants: ActivityReviewParticipant[]; groupSize: number; selectedId: string | null; disabled: boolean
  locale: string; copy: ActivityReviewCopy; onSelect: (memberId: string) => void
}) {
  const text = groupReviewCopy(locale, groupSize)
  const group = participants.filter((participant) => !participant.attendanceAdded)
  const added = participants.filter((participant) => participant.attendanceAdded)
  const cards = { selectedId, disabled, copy, onSelect }
  return <div className="space-y-5">
    {(group.length > 0 || added.length === 0) && <section aria-labelledby="activity-review-participants" className="space-y-3">
      <div className="flex items-center justify-between gap-2"><h2 id="activity-review-participants" className="text-base font-semibold">{text.title}</h2>{group.length > 1 && <span className="text-xs text-muted-foreground">{text.count(group.length)}</span>}</div>
      {group.length > 0 ? <ActivityReviewParticipantCards participants={group} {...cards} />
        : <div className="space-y-2 rounded-xl border border-dashed border-border p-5 text-center"><Users className="mx-auto size-5 text-primary/60" aria-hidden="true" /><p className="text-sm font-medium">{text.empty}</p><p className="text-xs leading-5 text-muted-foreground">{text.emptyHint}</p></div>}
    </section>}
    {added.length > 0 && <section aria-labelledby="activity-review-added" className="space-y-3">
      <div className="space-y-1"><h2 id="activity-review-added" className="text-sm font-semibold">{text.added}</h2><p className="text-xs leading-5 text-muted-foreground">{text.addedHint}</p></div>
      <ActivityReviewParticipantCards participants={added} {...cards} />
    </section>}
  </div>
}
