import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import AdminMembersPage from "./page"
import { MemberReviewMetrics } from "@/components/admin/MemberReviewMetrics"
import { MemberStatusBadge } from "@/components/admin/MemberStatusBadge"

const directory = vi.hoisted(() => vi.fn())
vi.mock("@/lib/queries/member-review-directory", () => ({ fetchReviewDirectory: directory }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: async () => ({ role: "admin" }) }))
vi.mock("@/lib/queries/duplicate-member-names", () => ({ fetchDuplicateMemberNames: async () => [] }))
vi.mock("@/components/admin/AdminTopBar", () => ({ AdminTopBar: () => null }))
vi.mock("@/components/admin/MemberTable", () => ({ MemberTable: () => null }))
vi.mock("@/components/admin/MemberListFilter", () => ({ MemberListFilter: () => null }))
vi.mock("@/components/shared/Pagination", () => ({ Pagination: () => null }))

describe("member dashboard and directory labels", () => {
  it.each([0, 1, 49, 50, 51])("shows %i accounts independently of pagination", async (total) => {
    directory.mockResolvedValueOnce({ items: [], total, page: 1, pageSize: 50, schools: [], redactedFields: [] })
    const html = renderToStaticMarkup(await AdminMembersPage({ searchParams: Promise.resolve({ status: "ignored" }) }))
    expect(html).toContain(`>${total} 个账号<`)
    expect(html).toContain("/admin/members/pending#ignored-applications")
    expect(directory).toHaveBeenCalledWith(expect.objectContaining({ status: "ignored", accountStatus: "active" }))
  })

  it("distinguishes unavailability from an empty directory or an empty queue", async () => {
    directory.mockRejectedValueOnce(new Error("offline"))
    const html = renderToStaticMarkup(await AdminMembersPage({ searchParams: Promise.resolve({}) }))
    expect(html).toContain("无法读取成员目录")
    expect(html).not.toContain("0 个账号")
    const cards = renderToStaticMarkup(createElement(MemberReviewMetrics, { stats: null }))
    expect(cards).toContain("申请统计读取失败")
    expect(cards).not.toContain(">0<")
  })

  it("links to the matching lists, showing inactive only when present", () => {
    const stats = { total: 22, approved: 7, pending: 5, rejected: 4, ignored: 3, unsubmitted: 2, inactive: 1 }
    const html = renderToStaticMarkup(createElement(MemberReviewMetrics, { stats }))
    for (const path of ["", "/pending", "?status=approved", "?status=rejected", "?status=ignored", "?status=unsubmitted", "?status=inactive"]) {
      expect(html).toContain(`href="/admin/members${path}"`)
    }
    expect(html).toContain("正常注册账号")
    expect(html).toContain(">22<")
    expect(renderToStaticMarkup(createElement(MemberReviewMetrics, { stats: { ...stats, total: 21, inactive: 0 } }))).not.toContain("非活动")
  })

  it("never assumes an unresolved state means waiting for interview", () => {
    const props = { status: "pending", profileStage: "submitted", onboardingStep: 4, hasIdentity: true }
    expect(renderToStaticMarkup(createElement(MemberStatusBadge, { ...props, ignored: true }))).toContain("已忽略")
    expect(renderToStaticMarkup(createElement(MemberStatusBadge, { ...props, ignored: false }))).toContain("待审核")
    expect(renderToStaticMarkup(createElement(MemberStatusBadge, { ...props, ignored: null }))).toContain("待核实")
    expect(renderToStaticMarkup(createElement(MemberStatusBadge, { ...props, profileStage: "not_started" }))).toContain("未填写")
  })
})
