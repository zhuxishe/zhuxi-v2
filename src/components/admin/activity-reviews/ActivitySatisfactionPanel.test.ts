import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { AdminActivitySatisfaction, AdminNotPlayedRow } from "@/lib/activity-satisfaction/types"
import { ActivitySatisfactionPanel } from "./ActivitySatisfactionPanel"

const row: AdminNotPlayedRow = { memberId: "m1", fullName: "林晓", nickname: "小森林", reason: "other_noshow", note: "约好后对方没有出现", resultId: "r", named: ["陈一"],
  group: [{ fullName: "陈一", declared: false }], status: "pending", decisionReason: null, decidedByName: null, decidedAt: null, version: 1, updatedAt: "2027-01-18T03:00:00Z" }
const data: AdminActivitySatisfaction = { kind: "matching", canViewNames: false, participantCount: 10, ratedCount: 6, average: 4.33, lowCount: 1,
  distribution: { 1: 1, 2: 0, 3: 0, 4: 0, 5: 5 }, tags: [{ tag: "script", praiseCount: 4, improveCount: 1 }],
  ratings: [{ stars: 1, tags: ["script"], note: "剧本太难" }], notPlayed: [row] }
const render = (value: AdminActivitySatisfaction, canManage = true) => renderToStaticMarkup(createElement(ActivitySatisfactionPanel, { roundId: "round", data: value, canManage, decideAction: async () => ({ success: true }) }))

describe("admin satisfaction panel", () => {
  it("summarises the ratings without revealing who gave them", () => {
    const html = render(data)
    expect(html).toContain("匹配满意度")
    expect(html).toContain("4.3")
    expect(html).toContain("6 / 10")
    expect(html).toContain("参评率 60%")
    expect(html).toContain("占 17%")
    expect(html).toContain("剧本内容")
    expect(html).toContain("剧本太难")
    expect(html).toContain("这里只显示汇总和不带姓名的意见")
    expect(html).not.toContain("样本不足")
  })
  it("warns about a small sample and shows names only when the database sent them", () => {
    expect(render({ ...data, ratedCount: 4, distribution: { 1: 1, 2: 0, 3: 0, 4: 0, 5: 3 } })).toContain("样本不足")
    const html = render({ ...data, canViewNames: true, ratings: [{ stars: 5, tags: [], note: "", memberId: "m9", fullName: "周宁", updatedAt: "2027-01-18T03:00:00Z" }] })
    expect(html).toContain("周宁")
    expect(html).toContain("你是超级管理员")
  })
  it("lists a one-sided declaration with both decisions available", () => {
    const html = render(data)
    expect(html).toContain("对方爽约 · 没来或一直不回复：陈一")
    expect(html).toContain("陈一（未申报）")
    expect(html).toContain("待确认：评分要求仍保留")
    expect(html).toContain('aria-label="确认免除 林晓"')
    expect(html).toContain('aria-label="不予免除 林晓"')
  })
  it("hides the decision buttons from an account that cannot manage, and offers only the opposite decision afterwards", () => {
    expect(render(data, false)).not.toContain("确认免除 林晓")
    const html = render({ ...data, notPlayed: [{ ...row, status: "exempt", decisionReason: "已联系双方核实", decidedByName: "管理员" }] })
    expect(html).not.toContain('aria-label="确认免除 林晓"')
    expect(html).toContain('aria-label="不予免除 林晓"')
    expect(html).toContain("管理员：已联系双方核实")
  })
  it("shows an event without the declaration list and an empty state without ratings", () => {
    const html = render({ ...data, kind: "event", ratedCount: 0, average: null, lowCount: 0, ratings: [], tags: [], notPlayed: [] })
    expect(html).toContain("活动满意度")
    expect(html).toContain("还没有玩家打分")
    expect(html).not.toContain("未成行申报</h3>")
  })
})
