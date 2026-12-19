import { notFound } from "next/navigation"
import { requireAdmin } from "@/lib/auth/admin"
import { fetchMember360, isMemberNotFoundError } from "@/lib/queries/member-center"
import { fetchReviewIgnore, fetchReviewPage } from "@/lib/queries/member-review-history"
import { normalizeAuditFilter } from "@/lib/member-master/review-history"
import { AdminTopBar } from "@/components/admin/AdminTopBar"
import { Member360Hub } from "@/components/admin/Member360Hub"
import { normalizeMember360Tab, parseMemberDirectoryPage } from "@/components/admin/member-center-utils"
import { fetchMemberCompositeScores } from "@/lib/queries/member-composite-scores"

interface Props {
  params: Promise<{ id: string }>
  searchParams: Promise<{ tab?: string; auditPage?: string; filter?: string }>
}

export default async function MemberDetailPage({ params, searchParams }: Props) {
  const admin = await requireAdmin()
  const [{ id }, query] = await Promise.all([params, searchParams])
  const activeTab = normalizeMember360Tab(query.tab)
  let member360
  let compositeScores
  try {
    ;[member360, compositeScores] = await Promise.all([
      fetchMember360(id),
      activeTab === "application" ? fetchMemberCompositeScores(id) : Promise.resolve(null),
    ])
  } catch (error) {
    if (isMemberNotFoundError(error)) notFound()
    throw error
  }
  const filter = activeTab === "audit" ? normalizeAuditFilter(query.filter) : "review"
  const [auditPage, ignore] = await Promise.all([
    ["audit", "history", "overview"].includes(activeTab) && (!member360.account?.anonymizedAt || activeTab === "audit")
      ? fetchReviewPage(member360, filter, activeTab === "overview" ? 1 : parseMemberDirectoryPage(query.auditPage))
      : null,
    member360.account?.anonymizedAt ? null : fetchReviewIgnore(id),
  ])

  return (
    <div>
      <AdminTopBar admin={admin} title="用户与成员 360" />
      <div className="p-3 sm:p-6">
        <Member360Hub
          data={member360}
          activeTab={activeTab}
          adminRole={admin.role}
          auditPage={auditPage}
          filter={filter}
          ignore={ignore}
          compositeScores={compositeScores}
        />
      </div>
    </div>
  )
}
