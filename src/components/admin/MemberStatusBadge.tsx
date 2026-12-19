import { cn } from "@/lib/utils"
import { memberReviewStatus, REVIEW_LABELS, type ReviewInput, type ReviewStatus } from "@/lib/member-master/review-status"

const TONES: Record<ReviewStatus, string> = {
  not_started: "bg-slate-100 text-slate-700",
  in_progress: "bg-sky-100 text-sky-800",
  pending: "bg-orange-100 text-orange-800",
  ignored: "bg-stone-100 text-stone-700",
  approved: "bg-green-100 text-green-800",
  rejected: "bg-red-100 text-red-800",
  inactive: "bg-gray-100 text-gray-600",
}

type Props = ReviewInput & { reviewStatus?: ReviewStatus | null }

export function MemberStatusBadge(props: Props) {
  const review = props.reviewStatus === undefined ? memberReviewStatus(props) : props.reviewStatus
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", review ? TONES[review] : "bg-amber-100 text-amber-900")}>
      {review ? REVIEW_LABELS[review] : "审核状态待核实"}
    </span>
  )
}
