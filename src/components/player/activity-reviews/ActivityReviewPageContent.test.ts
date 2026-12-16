import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { ActivityReviewContext } from "@/lib/activity-reviews/types"

vi.mock("@/app/app/matches/rounds/[roundId]/reviews/actions", () => ({ submitActivityReviewAction: vi.fn() }))
import { ActivityReviewPageContent } from "./ActivityReviewPageContent"
import { ActivityReviewScorePicker } from "./ActivityReviewScorePicker"
import { activityReviewCopy } from "@/lib/activity-reviews/copy"

const context: ActivityReviewContext = {
  roundId: "autumn", title: "秋季迎新派对", status: "open", opensAt: "2026-10-10T08:00:00Z", closesAt: "2026-10-17T08:00:00Z",
  reviewedCount: 2, participantCount: 31, canReview: true, canReport: true, eligible: true,
  settings: { enabled: true, opensAt: "2026-10-10T08:00:00Z", closesAt: "2026-10-17T08:00:00Z", openedAt: "2026-10-10T08:00:00Z", rosterConfirmed: true, version: 1 },
  participants: [{ memberId: "a", fullName: "王小竹", nickname: "竹叶", review: null, report: null }, { memberId: "b", fullName: "王小竹", nickname: "小溪", review: null, report: null }],
  total: 31, page: 1, pageSize: 20, search: "王",
}

describe("event review page content", () => {
  it("keeps the same layout for legacy and unified activities without adding an interaction checkbox", () => {
    const render = (reviewSystem?: "legacy" | "unified") => renderToStaticMarkup(createElement(ActivityReviewPageContent, {
      context: { ...context, reviewSystem }, locale: "zh", initialSelectedMemberId: "a",
    }))
    expect(render("legacy")).toBe(render())
    expect(render("unified")).toBe(render())
    expect(render("unified")).not.toContain('type="checkbox"')
  })
  it("keeps the original registration across participant search, clear and pagination", () => {
    const roundId = "30000000-0000-0000-0000-000000000042"
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, {
      context, locale: "zh", registrationReturn: { roundId, fromParticipation: true },
    }))
    expect(html).toContain(`name="returnRound" value="${roundId}"`)
    expect(html).toContain('name="from" value="participation"')
    expect(html).toContain(`returnRound=${roundId}&amp;from=participation`)
    expect(html).toContain(`/app/matching/survey?round=${roundId}&amp;from=participation`)
    expect(html).toContain("重新检查是否还有其他活动待评")
  })

  it("presents an authorized late submission instead of saying the closed deadline prevents rating", () => {
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, {
      context: { ...context, status: "closed", lateReview: true, reviewRequired: true, reviewedCount: 0 },
      locale: "zh", initialSelectedMemberId: "a",
    }))
    expect(html).toContain("可补评")
    expect(html).toContain("文字选填")
    expect(html).toContain("本次补评提交后不能修改")
    expect(html).toContain("保存评价")
    expect(html).not.toContain("当前不能新增或修改评分")
  })

  it("shows the required comment wording only for activities that carry the rule", () => {
    const render = (commentMinLength?: number) => renderToStaticMarkup(createElement(ActivityReviewPageContent, {
      context: { ...context, status: "closed", lateReview: true, reviewedCount: 0, settings: { ...context.settings, commentMinLength } },
      locale: "zh", initialSelectedMemberId: "a",
    }))
    const required = render(20)
    expect(required).toContain("必填")
    expect(required).toContain("请写下本次与这位玩家相处或活动中的感受、建议（20 字以上）")
    expect(required).toContain("需写 20 字以上评语")
    expect(required).not.toContain("选填")
    expect(render()).toContain("可以写下本次交流的感受、感谢或建议。")
    expect(render()).not.toContain("必填")
  })

  it("renders a scoped search, both identity fields and pagination", () => {
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, { context, locale: "zh" }))
    expect(html).toContain("王小竹"); expect(html).toContain("竹叶"); expect(html).toContain("小溪")
    expect(html).not.toContain("不需要评价所有人")
    expect(html).toContain("你已评价 2 位玩家")
    expect(html).toContain('action="/app/matches/rounds/autumn/reviews"')
    expect(html).toContain("page=2&amp;search=%E7%8E%8B")
  })

  it("does not reveal supplied participants to an ineligible page context", () => {
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, { context: { ...context, eligible: false }, locale: "zh" }))
    expect(html).not.toContain("王小竹")
    expect(html).not.toContain('role="search"')
    expect(html).toContain("本场互评暂不可用")
  })

  it("renders Japanese labels including half-point increments with no default selection", () => {
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, { context, locale: "ja", initialSelectedMemberId: "a" }))
    expect(html).not.toContain("全員を評価する必要はありません")
    expect(html).toContain("ニックネーム")
    expect(html).toContain("評価を保存")
    expect(html).toContain("0.5 点刻み")
    expect(html.match(/type="range"/g)).toHaveLength(1)
    expect(html).toContain('step="0.5"')
    expect(html).toContain('data-unselected="true"')
  })

  it("displays the exact saved half-point score on the slider", () => {
    const html = renderToStaticMarkup(createElement(ActivityReviewScorePicker, { value: 4.5, onChange: () => {}, copy: activityReviewCopy("zh") }))
    expect(html.match(/type="range"/g)).toHaveLength(1)
    expect(html).toContain('aria-valuetext="4.5 分"')
    expect(html).toContain('value="4.5"')
  })

  it("retains only the author's read-only records after eligibility is removed without revealing names or moderation notes", () => {
    const removed: ActivityReviewContext = { ...context, eligible: false, canReview: false, canReport: false,
      ownReviews: [{ id: "review-one", revieweeId: "12345678-private-member", score: 4.5, comment: "当时交流很愉快", version: 2, valid: true, updatedAt: "2026-10-10T12:00:00Z" }],
      ownReports: [{ id: "report-one", revieweeId: "12345678-private-member", category: "privacy", detail: "本人已提交的具体情况说明。", status: "reviewing", version: 3, createdAt: "2026-10-10T12:00:00Z", updatedAt: "2026-10-11T12:00:00Z", supplements: [{ detail: "本人补充的相关情况。", createdAt: "2026-10-11T12:00:00Z" }], internalNote: "ADMIN SECRET" }],
    }
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, { context: removed, locale: "zh" }))
    expect(html).toContain("我的评价与举报")
    expect(html).toContain("玩家信息暂不可用")
    expect(html).not.toContain("12345678")
    expect(html).not.toContain("当前版本")
    expect(html).toContain("当时交流很愉快")
    expect(html).toContain("本人已提交的具体情况说明。")
    expect(html).toContain("本人补充的相关情况。")
    expect(html).toContain("处理中")
    expect(html).not.toContain("王小竹")
    expect(html).not.toContain("ADMIN SECRET")
    expect(html).not.toContain("更新评价")
    expect(html).not.toContain("<textarea")
  })

  it("keeps submitted history available when search has no participant matches", () => {
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, { context: { ...context, participants: [], total: 0, ownReviews: [{ id: "review", revieweeId: "12345678-member", score: 3.5, comment: "搜索时仍然可见的本人评价", version: 1, valid: true, updatedAt: "2026-10-10T12:00:00Z" }] }, locale: "zh" }))
    expect(html).toContain("没有找到符合条件的玩家")
    expect(html).toContain("搜索时仍然可见的本人评价")
  })

  it("uses authorized history names outside the search page without displaying internal versions or empty comments", () => {
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, { context: { ...context, participants: [], total: 0,
      ownReviews: [{ id: "review", revieweeId: "private-id", score: 3.5, comment: "", version: 16, valid: true, updatedAt: "2026-10-10T12:00:00Z" }],
      historyTargets: [{ memberId: "private-id", fullName: "林青", nickname: "竹叶", canReview: true, canReport: true }],
    }, locale: "zh" }))
    expect(html).toContain("林青")
    expect(html).toContain("昵称 · 竹叶")
    expect(html).toContain("修改评价")
    expect(html).not.toContain("未填写文字评价")
    expect(html).not.toContain("当前版本")
    expect(html).not.toContain("private-id")
  })
})
