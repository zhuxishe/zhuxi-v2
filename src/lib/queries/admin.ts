import { requireAdmin } from "@/lib/auth/admin"
import { createAdminClient } from "@/lib/supabase/admin"
import { readReviewDirectory } from "./member-review-directory"

const keys = ["total", "unsubmitted", "pending", "ignored", "approved", "rejected", "inactive"] as const
export type DashboardStats = Record<typeof keys[number], number>

function checkedCounts(value: Record<string, unknown>): DashboardStats {
  for (const key of keys) {
    const count = value[key]
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new Error("计数异常")
  }
  const counts = value as DashboardStats
  if (counts.total !== counts.unsubmitted + counts.pending + counts.ignored + counts.approved + counts.rejected + counts.inactive) {
    throw new Error("计数不一致")
  }
  return counts
}

export async function fetchDashboardStats(): Promise<DashboardStats | null> {
  await requireAdmin()
  try {
    const summary = await readReviewDirectory({ p_summary: true })
    if (summary) return checkedCounts(summary)

    // Pre-migration fallback. Never treat a failed HEAD or a missing count as zero.
    const supabase = createAdminClient()
    const base = (columns = "id") => supabase.from("members").select(columns, { count: "exact", head: true })
      .eq("record_scope", "current").eq("account_status", "active").eq("is_test", false)
    const submitted = (ignored: boolean) => base(ignored
      ? "id,member_identity!inner(id),application_ignore:member_application_ignores!inner(member_id)"
      : "id,member_identity!inner(id),application_ignore:member_application_ignores(member_id)")
      .eq("status", "pending").in("profile_stage", ["submitted", "complete"]).eq("onboarding_step", 4)
    const results = await Promise.all([
      base(), base().eq("status", "pending"), submitted(false).is("application_ignore", null), submitted(true),
      base().eq("status", "approved"), base().eq("status", "rejected"), base().eq("status", "inactive"),
    ])
    const [total, rawPending, pending, ignored, approved, rejected, inactive] = results.map(({ count, error }) => {
      if (error || count === null) throw new Error("缺失计数")
      return count
    })
    return checkedCounts({ total, pending, ignored, approved, rejected, inactive, unsubmitted: rawPending - pending - ignored })
  } catch {
    console.error("[fetchDashboardStats] member counts unavailable")
    return null
  }
}
