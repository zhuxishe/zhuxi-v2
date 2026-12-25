import type { ActivityReviewCopy } from "@/lib/activity-reviews/copy"
import type { ActivityReviewParticipant } from "@/lib/activity-reviews/types"

export function ActivityReviewParticipantCards({ participants, selectedId, disabled, copy, onSelect }: {
  participants: ActivityReviewParticipant[]; selectedId: string | null; disabled: boolean; copy: ActivityReviewCopy; onSelect: (memberId: string) => void
}) {
  return <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
    {participants.map((participant) => <button key={participant.memberId} type="button" onClick={() => onSelect(participant.memberId)} aria-pressed={selectedId === participant.memberId} disabled={disabled}
      className={`flex min-h-20 min-w-0 items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-wait disabled:opacity-60 ${selectedId === participant.memberId ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card hover:border-primary/40"}`}>
      <span className="min-w-0 space-y-1"><span className="block break-words text-sm font-semibold">{participant.fullName || copy.unnamed}</span><span className="block break-words text-xs leading-5 text-muted-foreground">{participant.nickname ? `${copy.nickname} · ${participant.nickname}` : copy.noNickname}</span>{participant.report && <span className="block text-[11px] text-muted-foreground">{copy.reportedBadge}</span>}</span>
      <span className="flex shrink-0 flex-col items-end gap-1"><span className={`rounded-full px-2 py-1 text-[10px] font-medium ${participant.review ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{participant.review ? copy.reviewedBadge : copy.unreviewed}</span>{participant.review && <span className="text-xs font-semibold tabular-nums text-primary">{copy.scoreLabel(participant.review.score)}</span>}</span>
    </button>)}
  </div>
}
