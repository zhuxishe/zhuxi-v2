import { requireAdmin } from "@/lib/auth/admin"
import { fetchRound, fetchRoundSubmissions, fetchRoundStats, fetchRoundSubmissionCounts, fetchLatestRoundSessionId } from "@/lib/queries/rounds"
import { fetchMemberBriefList } from "@/lib/queries/members"
import { AdminTopBar } from "@/components/admin/AdminTopBar"
import { RoundDetailClient } from "@/components/admin/RoundDetailClient"
import { notFound } from "next/navigation"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { fetchAdminActivityReviewRoundSummary } from "@/lib/activity-reviews/queries"
import { getRoundPurpose } from "@/lib/matching/round-config"
import { fetchRoundMatchingRuns } from "@/lib/queries/matching-runs"
import { fetchMatchingEligibilitySummary } from "@/lib/matching/eligibility-summary"
import { fetchLinkedLargeActivitySummaries } from "@/lib/activity-registration-links/admin-summaries"
import { isLinkableSignupRound } from "@/lib/activity-registration-links/eligibility"
import { manageRoundRegistration } from "./registration-actions"

interface Props {
  params: Promise<{ id: string }>
  searchParams: Promise<{ submissionsPage?: string }>
}

export default async function RoundDetailPage({ params, searchParams }: Props) {
  const { id } = await params
  const admin = await requireAdmin()

  let round
  try {
    round = await fetchRound(id)
  } catch {
    notFound()
  }

  const requestedPage = Number((await searchParams).submissionsPage)
  const [records, stats, allMembers, activityReviewSummary, runs, eligibility, registrationLinks, latestSessionId] = await Promise.all([
    fetchRoundSubmissionCounts(id).then(async (counts) => {
      const maxPage = Math.max(1, Math.ceil(counts.total / 500))
      const page = Number.isSafeInteger(requestedPage) ? Math.min(maxPage, Math.max(1, requestedPage)) : 1
      return { counts, page, submissions: await fetchRoundSubmissions(id, page) }
    }),
    fetchRoundStats(id),
    fetchMemberBriefList(),
    getRoundPurpose(round.purpose) === "registration" ? fetchAdminActivityReviewRoundSummary(id) : Promise.resolve(null),
    getRoundPurpose(round.purpose) === "matching" ? fetchRoundMatchingRuns(id) : Promise.resolve([]),
    getRoundPurpose(round.purpose) === "matching"
      ? fetchMatchingEligibilitySummary(id).then((summary) => ({ summary, error: null })).catch(() => ({
        summary: null,
        error: "暂时无法读取本轮资格人数，请刷新后重试；当前资格人数未知，不能据此判断无人符合资格。",
      }))
      : Promise.resolve({ summary: null, error: null }),
    !round.is_test ? fetchLinkedLargeActivitySummaries([id]) : Promise.resolve(null),
    getRoundPurpose(round.purpose) === "matching" ? fetchLatestRoundSessionId(id) : Promise.resolve(null),
  ])
  const registrationLink = registrationLinks?.[id]

  return (
    <div>
      <AdminTopBar admin={admin} title="轮次详情" />
      <div className="p-6">
        <Link
          href="/admin/matching"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground mb-4 hover:text-foreground"
        >
          <ArrowLeft className="size-4" /> 返回匹配管理
        </Link>
        <RoundDetailClient
          key={round.id}
          round={round}
          initialNow={new Date().toISOString()}
          submissions={records.submissions}
          submissionCounts={records.counts}
          submissionPage={records.page}
          registrationAction={manageRoundRegistration}
          latestSessionId={latestSessionId}
          stats={stats}
          allMembers={allMembers}
          canManageSubmissions={admin.role === "super_admin"}
          canImportMembers={admin.role === "super_admin"}
          activityReviewSummary={activityReviewSummary}
          initialRuns={runs}
          eligibilitySummary={eligibility.summary}
          eligibilitySummaryError={eligibility.error}
          registrationLink={registrationLink ?? (registrationLinks && isLinkableSignupRound(round) ? null : undefined)}
        />
      </div>
    </div>
  )
}
