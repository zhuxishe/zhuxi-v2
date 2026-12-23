import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { AdminNotPlayedRow, AdminSatisfactionOverviewRow } from "@/lib/activity-satisfaction/types"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/admin/activity-reviews/not-played" }))
vi.mock("@/app/admin/login/actions", () => ({ logoutAdmin: vi.fn() }))
import { NotPlayedQueue } from "./NotPlayedQueue"
import { SatisfactionOverview, satisfactionEndLabel, satisfactionSampleIsSmall } from "./SatisfactionOverview"
import { AdminSidebar } from "@/components/admin/AdminSidebar"

const row: AdminNotPlayedRow = { roundId: "10000000-0000-4000-8000-000000000001", roundName: "一月匹配活动", isTest: false, memberId: "m1", fullName: "林晓", nickname: null,
  reason: "other_noshow", note: "约好后对方没有出现", resultId: "r", named: ["陈一"], group: [{ fullName: "陈一", declared: false }], status: "pending",
  decisionReason: null, decidedByName: null, decidedAt: null, version: 1, updatedAt: "2027-01-18T03:00:00Z" }
const queue = (rows: AdminNotPlayedRow[], total = rows.length, page = 1, filter: "pending" | "all" = "pending") => renderToStaticMarkup(createElement(NotPlayedQueue, {
  result: { status: "ready", data: { rows, total, page, pageSize: 30, pendingCount: 2 } }, filter, decideAction: async () => ({ success: true }) }))

describe("not-played queue", () => {
  it("names the activity on each row and offers both decisions", () => {
    const html = queue([row])
    expect(html).toContain("待确认（2）")
    expect(html).toContain('href="/admin/activity-reviews?roundId=10000000-0000-4000-8000-000000000001"')
    expect(html).toContain("一月匹配活动")
    expect(html).toContain('aria-label="确认免除 林晓"')
    expect(html).toContain('aria-label="不予免除 林晓"')
    expect(html).not.toContain("分页")
  })
  it("marks a rehearsal and explains a declaration that no longer needs staff", () => {
    const html = queue([{ ...row, isTest: true, status: "reviewed" }], 1, 1, "all")
    expect(html).toContain("测试")
    expect(html).toContain("已自行评价搭档，无需确认")
  })
  it("pages a long list and keeps the filter in the links", () => {
    const html = queue([row], 65, 2, "all")
    expect(html).toContain("第 2 / 3 页 · 共 65 条")
    expect(html).toContain('href="/admin/activity-reviews/not-played?status=all"')
    expect(html).toContain('href="/admin/activity-reviews/not-played?status=all&amp;page=3"')
  })
  it("shows a clear empty state and a notice before the database upgrade", () => {
    expect(queue([])).toContain("没有等待确认的未成行申报。")
    const html = renderToStaticMarkup(createElement(NotPlayedQueue, { result: { status: "unavailable" }, filter: "pending", decideAction: async () => ({ success: true }) }))
    expect(html).toContain("数据库升级尚未就绪")
  })
})

describe("satisfaction overview", () => {
  const base: AdminSatisfactionOverviewRow = { roundId: "r1", roundName: "冬日恋综观察站", kind: "event", isTest: false, endedAt: "2027-01-16T10:00:00Z", closesAt: null,
    participantCount: 43, ratedCount: 30, average: 4.37, lowCount: 3, notPlayedCount: 0, pendingCount: 0 }
  const render = (rows: AdminSatisfactionOverviewRow[]) => renderToStaticMarkup(createElement(SatisfactionOverview, { result: { status: "ready", data: rows } }))
  it("lists one activity per row with rounded numbers", () => {
    const html = render([base])
    expect(html).toContain("冬日恋综观察站")
    expect(html).toContain("大型活动")
    expect(html).toContain("4.4")
    expect(html).toContain("30 / 43")
    expect(html).toContain("70%")
    expect(html).toContain("10%")
    expect(html).not.toContain("样本不足")
  })
  it("flags a small sample and links pending declarations to the queue", () => {
    const html = render([{ ...base, roundId: "r2", kind: "matching", ratedCount: 4, participantCount: 20, average: 5, lowCount: 0, notPlayedCount: 3, pendingCount: 2 }])
    expect(html).toContain("样本不足")
    expect(html).toContain("匹配活动")
    expect(html).toContain("2 条待确认")
    expect(html).toContain('href="/admin/activity-reviews/not-played"')
  })
  it("judges the sample by count and by response rate", () => {
    expect(satisfactionSampleIsSmall({ ratedCount: 4, participantCount: 6 })).toBe(true)
    expect(satisfactionSampleIsSmall({ ratedCount: 9, participantCount: 20 })).toBe(true)
    expect(satisfactionSampleIsSmall({ ratedCount: 10, participantCount: 20 })).toBe(false)
  })
  it("shows the last day of a matching activity instead of the following midnight", () => {
    expect(satisfactionEndLabel({ kind: "matching", endedAt: "2027-02-20T15:00:00Z" })).toBe("2027-02-20")
    expect(satisfactionEndLabel({ kind: "event", endedAt: "2027-02-06T12:00:00Z" })).toBe("2027-02-06 21:00")
    expect(satisfactionEndLabel({ kind: "event", endedAt: null })).toBe("未设置")
  })
  it("explains an empty list and a database that is not upgraded yet", () => {
    expect(render([])).toContain("还没有收集满意度的活动")
    expect(renderToStaticMarkup(createElement(SatisfactionOverview, { result: { status: "unavailable" } }))).toContain("数据库升级尚未就绪")
  })
})

describe("sidebar entries", () => {
  it("shows both pages and the pending count only when there is one", () => {
    const html = renderToStaticMarkup(createElement(AdminSidebar, { role: "admin", badges: { notPlayed: 3 } }))
    expect(html).toContain('href="/admin/activity-reviews/satisfaction"')
    expect(html).toContain('title="未成行申报（3 条待处理）"')
    expect(html).toMatch(/aria-current="page"[^>]*>(?:(?!<\/a>).)*未成行申报/)
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    const quiet = renderToStaticMarkup(createElement(AdminSidebar, { role: "admin" }))
    expect(quiet).toContain('title="未成行申报"')
    expect(quiet).not.toContain("条待处理")
  })
})
