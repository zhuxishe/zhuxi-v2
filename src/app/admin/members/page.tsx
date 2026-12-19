import { requireAdmin } from "@/lib/auth/admin"
import Link from "next/link"
import { fetchReviewDirectory } from "@/lib/queries/member-review-directory"
import { AdminTopBar } from "@/components/admin/AdminTopBar"
import { MemberTable } from "@/components/admin/MemberTable"
import { MemberListFilter } from "@/components/admin/MemberListFilter"
import { Pagination } from "@/components/shared/Pagination"
import { parseMemberDirectoryPage } from "@/components/admin/member-center-utils"
import { normalizeCurrentMemberDirectoryFilters } from "@/lib/member-master/current-member-directory"
import { normalizeMemberDirectoryControls } from "@/lib/member-master/directory-controls"
import { fetchDuplicateMemberNames } from "@/lib/queries/duplicate-member-names"
import { DuplicateMemberNames } from "@/components/admin/DuplicateMemberNames"

interface Props {
  searchParams: Promise<{
    status?: string
    accountStatus?: string
    profileStage?: string
    source?: string
    search?: string
    page?: string
    school?: string | string[]
    sort?: string
    schoolOrder?: string
  }>
}

const PAGE_SIZE = 50

export default async function AdminMembersPage({ searchParams }: Props) {
  const admin = await requireAdmin()
  const params = await searchParams
  const page = Math.min(parseMemberDirectoryPage(params.page), 100000)
  const filters = normalizeCurrentMemberDirectoryFilters(params)
  const controls = normalizeMemberDirectoryControls(params, admin.role === "super_admin")
  const [directory, duplicateNames] = await Promise.all([fetchReviewDirectory({
    ...controls,
    status: filters.status,
    accountStatus: filters.accountStatus,
    profileStage: filters.profileStage,
    recordSource: filters.recordSource,
    search: params.search,
    page,
    pageSize: PAGE_SIZE,
  }).catch(() => null), fetchDuplicateMemberNames()])

  return (
    <div>
      <AdminTopBar admin={admin} title="用户与成员中心" />
      <div className="p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">
              用户与成员目录
              {directory && <span className="ml-3 text-sm font-medium text-muted-foreground">{directory.total} 个账号</span>}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">默认显示正常注册账号，包含尚未提交资料的用户。测试账号和旧记录不计入。</p>
            {filters.status === "unsubmitted" && <p className="mt-1 text-sm text-muted-foreground">尚未提交资料包括未填写和填写中。</p>}
            {filters.status === "ignored" && <p className="mt-1 text-sm text-muted-foreground">已忽略的申请不计入待处理人数，可在申请列表查看备注或恢复。</p>}
          </div>
          <Link className="text-sm font-medium text-primary hover:underline"
            href={filters.status === "ignored" ? "/admin/members/pending#ignored-applications" : "/admin/members/pending"}>
            {filters.status === "ignored" ? "管理已忽略申请" : "处理待审核申请"}
          </Link>
        </div>
        <MemberListFilter
          key={params.search ?? ""}
          currentStatus={filters.status}
          currentAccountStatus={filters.accountStatus}
          currentProfileStage={filters.profileStage}
          currentRecordSource={filters.recordSource}
          currentSearch={params.search ?? ""}
          canSearchHighRisk={admin.role === "super_admin"}
        />
        {directory ? <>
          <div className="rounded-xl bg-card ring-1 ring-foreground/10">
            <MemberTable
              members={directory.items}
              canViewHighRisk={admin.role === "super_admin"}
              redactedFields={directory.redactedFields}
              schools={directory.schools}
              selectedSchools={controls.schools}
              sort={controls.sort}
              schoolOrder={controls.schoolOrder}
            />
          </div>
          <Pagination total={directory.total} page={directory.page} pageSize={directory.pageSize} />
        </> : <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">无法读取成员目录，请刷新后重试。</p>}
        <DuplicateMemberNames groups={duplicateNames} />
      </div>
    </div>
  )
}
