import { actorLabel, isReviewDecision } from "@/lib/member-master/review-history"
import { memberReviewStatus, REVIEW_LABELS } from "@/lib/member-master/review-status"
import { formatAdminDateTime } from "@/lib/admin-datetime"
import { fetchMember360 } from "./member-center"
import { fetchReviewIgnore, fetchReviewPage } from "./member-review-history"

export interface DecisionConflict {
  status?: string
  details?: { actor: string; time: string; reason: string }
}

/** Called only after requireAdmin. The authenticated 360 reader also checks the
 * current role. Do not put raw audit data or a prior decision into an error. */
export async function getDecisionConflict(memberId: string): Promise<DecisionConflict> {
  try {
    const data = await fetchMember360(memberId)
    if (!data.account || data.account.anonymizedAt || data.member.memberId !== memberId
      || data.account.accountStatus !== "active" || ["legacy","import"].includes(data.member.recordSource ?? "")) return {}
    const ignore = await fetchReviewIgnore(memberId)
    const current = memberReviewStatus({
      ...data.member, hasIdentity: !!data.identity, ignored: ignore === undefined ? null : !!ignore,
    })
    if (!current) return {}
    const status = REVIEW_LABELS[current]
    if (current === "ignored" && ignore) return { status, details: {
      actor: ignore.actor_name, time: formatAdminDateTime(ignore.ignored_at), reason: ignore.reason,
    } }
    if (current !== data.member.status) return { status }
    const latest = (await fetchReviewPage(data, "review", 1))?.latest
    if (!latest || !isReviewDecision(latest) || latest.after_values?.status !== current ||
      latest.values_redacted || latest.anonymized_subject) return { status }
    return { status, details: {
      actor: actorLabel(latest), time: formatAdminDateTime(latest.created_at), reason: latest.reason?.trim() || "未记录",
    } }
  } catch {
    return {}
  }
}
