import { describe, expect, it } from "vitest"
import { buildMiniRoundCardState } from "../../packages/miniprogram/src/lib/round-state"

describe("mini round state helpers", () => {
  it("builds open round card state from round and submission presence", () => {
    expect(buildMiniRoundCardState(
      { id: "r1", round_name: "四月轮次", survey_end: "2026-04-20" },
      true
    )).toEqual({
      title: "当前匹配轮次",
      roundName: "四月轮次",
      statusText: "已提交 — 点击修改",
      statusTone: "done",
      deadlineText: "截止: 2026-04-20",
      canOpenSurvey: true,
    })
  })

  it("returns null when no open round exists", () => {
    expect(buildMiniRoundCardState(null, false)).toBeNull()
  })

  it("keeps an existing player's edit link at capacity and shows the full state to newcomers", () => {
    const cap = { capacity: 30, registered_count: 30, is_registered: false }
    const round = { id: "r1", round_name: "十二月", survey_end: null, registrationCapacity: cap }
    expect(buildMiniRoundCardState(round, false)?.statusText).toContain("报名已满")
    expect(buildMiniRoundCardState({ ...round, registrationCapacity: { ...cap, registered_count: 29 } }, false)?.statusText).toContain("仅剩 1 个名额")
    expect(buildMiniRoundCardState({ ...round, registrationCapacity: { ...cap, is_registered: true } }, true)?.statusText).toBe("已提交 — 点击修改")
    expect(buildMiniRoundCardState({ ...round, previouslyCancelled: true }, false)?.statusText).toBe("报名已取消 · 当前名额已满")
    expect(buildMiniRoundCardState({ ...round, registrationCapacity: null, previouslyCancelled: true }, false)?.statusText).toBe("报名已取消 · 点击重新报名")
  })
})
