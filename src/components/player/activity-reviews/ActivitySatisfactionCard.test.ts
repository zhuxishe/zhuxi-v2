import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { ActivitySatisfactionState, SatisfactionRecord } from "@/lib/activity-satisfaction/types"

vi.mock("@/app/app/matches/rounds/[roundId]/reviews/satisfaction-actions", () => ({ saveActivitySatisfactionAction: vi.fn(), declareActivityNotPlayedAction: vi.fn() }))
import { ActivitySatisfactionCard } from "./ActivitySatisfactionCard"
import { ActivityReviewedLine } from "./ActivityReviewedLine"

const record: SatisfactionRecord = { outcome: "rated", stars: 4, tags: ["venue"], note: "", reason: null, namedMemberIds: [], decision: null, version: 1, updatedAt: "" }
const base: ActivitySatisfactionState = { kind: "event", canSubmit: true, canDeclareNotPlayed: false, group: [], record: null, reviewExempt: false }
const partner = { memberId: "m2", fullName: "林晓", nickname: null }
const render = (initial: ActivitySatisfactionState, locale = "zh") => renderToStaticMarkup(createElement(ActivitySatisfactionCard, { roundId: "round", initial, locale }))
const checked = (html: string) => html.match(/aria-checked="true" aria-label="([^"]+)"/)?.[1]

describe("activity satisfaction card", () => {
  it("asks an event participant in one row without the not-played entry", () => {
    const html = render(base)
    expect(html).toContain("这次活动满意吗？")
    expect(html.match(/role="radio"/g)).toHaveLength(5)
    expect(checked(html)).toBeUndefined()
    expect(html).not.toContain("本次没有玩成？")
  })
  it("offers the not-played entry only on a matching activity that is still open", () => {
    expect(render({ ...base, kind: "matching", canDeclareNotPlayed: true })).toContain("本次没有玩成？")
    expect(render({ ...base, kind: "matching", canDeclareNotPlayed: true, canSubmit: false, record })).not.toContain("本次没有玩成？")
  })
  it("collapses a saved rating to its title and stars", () => {
    const html = render({ ...base, record })
    expect(html).toContain("活动满意度")
    expect(checked(html)).toBe("4 星")
    expect(html).not.toContain("哪里做得好")
  })
  it("shows nothing once the window closed without a rating, and a read-only row with one", () => {
    expect(render({ ...base, canSubmit: false })).toBe("")
    const html = render({ ...base, canSubmit: false, record })
    expect(html.match(/disabled=""/g)).toHaveLength(5)
  })
  it("explains a one-sided declaration and keeps it editable", () => {
    const html = render({ ...base, kind: "matching", canDeclareNotPlayed: true, group: [partner], record: { ...record, outcome: "not_played", stars: null, tags: [], reason: "schedule" } })
    expect(html).toContain("本次未成行")
    expect(html).toContain("双方时间没约上")
    expect(html).toContain("对方也填写未成行，或工作人员确认后")
    expect(html).toContain("修改")
    expect(html).not.toContain('role="radio"')
  })
  it("uses group wording for three or more members", () => {
    const html = render({ ...base, kind: "matching", group: [partner, { ...partner, memberId: "m3" }], record: { ...record, outcome: "not_played", stars: null, tags: [], reason: "other_noshow" } })
    expect(html).toContain("有组员爽约")
    expect(html).toContain("组员都填写未成行")
  })
  it("locks a declaration that staff decided and says what follows", () => {
    const declared = { ...record, outcome: "not_played" as const, stars: null, tags: [], reason: "schedule" as const }
    const exempt = render({ ...base, kind: "matching", group: [partner], reviewExempt: true, record: { ...declared, decision: "exempt" } })
    expect(exempt).toContain("本场也不再要求评价搭档")
    expect(exempt).not.toContain("修改")
    expect(render({ ...base, kind: "matching", group: [partner], record: { ...declared, decision: "rejected" } })).toContain("本场仍需评价一位搭档")
  })
  it("renders a short Japanese title", () => expect(render(base, "ja")).toContain("満足度"))
})

describe("one-line reviewed hint", () => {
  const line = (count: number, locale = "zh") => renderToStaticMarkup(createElement(ActivityReviewedLine, { count, locale }))
  it("keeps the privacy promise and drops the tick at zero", () => {
    expect(line(0)).toContain("还没有评价玩家")
    expect(line(0)).toContain("不会向对方或其他玩家公开")
    expect(line(0)).not.toContain("<svg")
    expect(line(2)).toContain("你已评价 2 位玩家")
    expect(line(2)).toContain("<svg")
  })
})
