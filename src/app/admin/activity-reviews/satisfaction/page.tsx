import { AdminTopBar } from "@/components/admin/AdminTopBar"
import { SatisfactionOverview } from "@/components/admin/activity-reviews/SatisfactionOverview"
import { requireAdmin } from "@/lib/auth/admin"
import { fetchAdminSatisfactionOverview } from "@/lib/activity-satisfaction/queries"

export default async function AdminSatisfactionOverviewPage() {
  const admin = await requireAdmin()
  const result = await fetchAdminSatisfactionOverview()
  return <div><AdminTopBar admin={admin} title="活动满意度" /><SatisfactionOverview result={result} /></div>
}
