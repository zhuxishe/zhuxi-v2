import { AdminTopBar } from "@/components/admin/AdminTopBar"
import { AdminActivityReviewsClient } from "@/components/admin/activity-reviews/AdminActivityReviewsClient"
import { requireAdmin } from "@/lib/auth/admin"
import { fetchAdminActivityReviews } from "@/lib/activity-reviews/queries"
import { fetchAdminReviewRequirements } from "@/lib/activity-reviews/requirements-admin"
import { fetchAdminActivitySatisfaction } from "@/lib/activity-satisfaction/queries"
import { decideActivityNotPlayedAction } from "./satisfaction-actions"
import { confirmActivityReviewRosterAction, moderateActivityReportAction, moderateActivityReviewAction, restoreReviewRegistrationAction, saveActivityReviewSettingsAction, setActivityReviewExemptionAction } from "./actions"

export default async function AdminActivityReviewsPage({ searchParams }: { searchParams: Promise<{ roundId?: string; memberId?: string }> }) {
  const admin = await requireAdmin()
  const params = await searchParams
  const data = await fetchAdminActivityReviews({ roundId: params.roundId, memberId: params.memberId })
  const [requirements, satisfaction] = data.context
    ? await Promise.all([fetchAdminReviewRequirements(data.context.roundId), fetchAdminActivitySatisfaction(data.context.roundId)]) : [undefined, null]

  return <div><AdminTopBar admin={admin} title="活动互评" /><AdminActivityReviewsClient data={data} requirements={requirements} satisfaction={satisfaction} actions={{ decideNotPlayedAction: decideActivityNotPlayedAction, saveSettingsAction: saveActivityReviewSettingsAction, confirmRosterAction: confirmActivityReviewRosterAction, moderateReviewAction: moderateActivityReviewAction, moderateReportAction: moderateActivityReportAction, setExemptionAction: setActivityReviewExemptionAction, restoreRegistrationAction: restoreReviewRegistrationAction }} /></div>
}
