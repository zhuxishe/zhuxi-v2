import { AdminTopBar } from "@/components/admin/AdminTopBar"
import { NotPlayedQueue } from "@/components/admin/activity-reviews/NotPlayedQueue"
import { requireAdmin } from "@/lib/auth/admin"
import { fetchAdminNotPlayedQueue, normalizeNotPlayedFilter, normalizeNotPlayedPage } from "@/lib/activity-satisfaction/queries"
import { decideActivityNotPlayedAction } from "../satisfaction-actions"

export default async function AdminNotPlayedPage({ searchParams }: { searchParams: Promise<{ status?: string | string[]; page?: string | string[] }> }) {
  const admin = await requireAdmin()
  const params = await searchParams
  const filter = normalizeNotPlayedFilter(params.status)
  const result = await fetchAdminNotPlayedQueue(filter, normalizeNotPlayedPage(params.page))
  return <div><AdminTopBar admin={admin} title="未成行申报" /><NotPlayedQueue result={result} filter={filter} decideAction={decideActivityNotPlayedAction} /></div>
}
