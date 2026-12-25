import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { activityReviewErrorMessage } from "@/lib/activity-reviews/copy"
import { mapReviewContext } from "@/lib/activity-reviews/mappers"

vi.mock("@/app/app/matches/rounds/[roundId]/reviews/actions", () => ({ submitActivityReviewAction: vi.fn(), submitActivityNoMatchRequestAction: vi.fn() }))
import { ActivityReviewPageContent } from "./ActivityReviewPageContent"

const settings = { enabled: true, opens_at: "2026-12-20T00:00:00Z", closes_at: "2099-12-28T00:00:00Z", opened_at: "2026-12-20T00:00:00Z", roster_confirmed: true, version: 1, review_system: "unified", review_policy: "unified_v2" }
const person = (id: string, name: string, added = false) => ({ member_id: id, full_name: name, nickname: null, attendance_added: added })
const response = (groupSize: number | null | undefined, participants: ReturnType<typeof person>[]) => ({
  round_id: "winter", round_name: "示例匹配活动", settings, eligible: true, can_review: true, can_report: true, review_system: "unified", review_policy: "unified_v2",
  ...(groupSize === undefined ? {} : { group_size: groupSize }), participants, participant_count: participants.length, total: participants.length, page: 1, page_size: 24, reviews: [], reports: [],
})
const render = (value: unknown, locale = "zh") => renderToStaticMarkup(createElement(ActivityReviewPageContent, { context: mapReviewContext(value), locale }))

describe("matching group review list", () => {
  it("names the partner of a pair and drops the search and the whole-activity count", () => {
    const html = render(response(2, [person("a", "林晓")]))
    expect(html).toContain("你的搭档")
    expect(html).toContain("点击上方搭档的卡片")
    expect(html).not.toContain('role="search"')
    expect(html).not.toContain("位本场玩家")
    expect(html).not.toContain("临时补录")
    expect(html).toContain('aria-pressed="false"')
  })
  it("counts the other members of a larger group", () => {
    const html = render(response(4, [person("a", "林晓"), person("b", "陈一"), person("c", "周宁")]))
    expect(html).toContain("你的同组成员")
    expect(html).toContain("3 位")
    expect(html).toContain("先选择一位同组成员")
  })
  it("separates attendees added by staff from the group", () => {
    const html = render(response(2, [person("a", "林晓"), person("d", "补录成员", true)]))
    expect(html.indexOf("林晓")).toBeLessThan(html.indexOf("临时补录的参与者"))
    expect(html.indexOf("临时补录的参与者")).toBeLessThan(html.indexOf("补录成员"))
  })
  it("explains an empty group without asking the player to search", () => {
    const html = render(response(2, []))
    expect(html).toContain("搭档目前无法评价")
    expect(html).toContain("也不影响之后报名")
    expect(html).not.toContain("没有找到符合条件的玩家")
  })
  it("treats an old search link without a match as a search, not as an empty group", () => {
    const html = renderToStaticMarkup(createElement(ActivityReviewPageContent, { context: mapReviewContext(response(2, []), "别组成员"), locale: "zh" }))
    expect(html).toContain("没有找到符合条件的玩家")
    expect(html).toContain("清除")
    expect(html).not.toContain("搭档目前无法评价")
  })
  it.each([["an event", null], ["a database without the new field", undefined]])("keeps the full searchable list for %s", (_name, size) => {
    const html = render(response(size, [person("a", "林晓"), person("d", "补录成员", true)]))
    expect(html).toContain("选择玩家")
    expect(html).toContain("2 位本场玩家")
    expect(html).toContain('role="search"')
    expect(html).not.toContain("临时补录的参与者")
  })
  it("has Japanese wording for the list and the rejected submission", () => {
    expect(render(response(2, [person("a", "林晓")]), "ja")).toContain("マッチングした相手")
    expect(render(response(3, [person("a", "林晓"), person("b", "陈一")]), "ja")).toContain("同じグループのメンバー")
    expect(activityReviewErrorMessage("PEER_NOT_IN_GROUP", "ja")).toContain("同じグループ")
    expect(activityReviewErrorMessage("PEER_NOT_IN_GROUP", "zh")).toBe("匹配活动只能评价自己的搭档或同组成员，请刷新页面查看名单。")
  })
})
