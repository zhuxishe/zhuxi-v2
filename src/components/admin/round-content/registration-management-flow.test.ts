// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { normalizeRoundConfig } from "@/lib/matching/round-config"
import { RoundSubmissionRecords } from "./RoundSubmissionRecords"

const action = vi.fn(), refresh = vi.fn(), noop = () => {}
const row = { id: "row-1", member_id: "player-1", updated_at: "2026-12-02T00:00:00.345678Z", message: "PRIVATE ANSWERS",
  member: { member_identity: { full_name: "白竹", school_name: "示例大学" } } }
let root: Root

async function render({ matching = false, cancelled = false, blocked = "", showRaw = false, total = 504 } = {}) {
  await act(async () => root.render(createElement(RoundSubmissionRecords, {
    roundName: "十二月活动", purpose: matching ? "matching" : "registration", config: normalizeRoundConfig({}),
    submissions: [{ ...row, cancelled_at: cancelled ? "2026-12-02T05:00:00Z" : null, cancelled_by_staff: cancelled }], editable: showRaw, showRaw,
    onEdit: noop, onCreate: noop, counts: { total, active: total - 1 }, page: total > 500 ? 2 : 1,
    management: { roundId: "round", action, blocked, matchingHref: "/admin/matching/example", onRefresh: refresh },
  })))
}

function button(label: string) {
  return [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!
}
async function click(label: string) { await act(async () => button(label).click()) }
async function reason(text: string) {
  const input = document.querySelector("textarea")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("staff registration management in the player row", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    document.body.innerHTML = '<div id="root"></div>'
    root = createRoot(document.getElementById("root")!)
  })
  afterEach(async () => { await act(async () => root.unmount()) })

  it.each([false, true])("lets an ordinary admin cancel from the player row with an audited reason (matching=%s)", async (matching) => {
    action.mockResolvedValue({ success: true })
    await render({ matching })
    expect(document.querySelector("h3")?.textContent).toContain("有效 503 人 · 已取消 1 人 · 共 504 份")
    expect(document.body.textContent).not.toContain(row.message)
    expect(document.querySelector('a[href="?submissionsPage=1#round-submissions"]')).not.toBeNull()
    await click("取消报名")
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("成员 ID player-1")
    expect(button("确认取消报名").disabled).toBe(true)
    await reason("    ")
    expect(button("确认取消报名").disabled).toBe(true)
    await reason("  玩家要求退出  ")
    await click("确认取消报名")
    expect(action).toHaveBeenCalledExactlyOnceWith({ roundId: "round", submissionId: row.id, expectedUpdatedAt: row.updated_at,
      operation: "cancel", reason: "玩家要求退出" })
    expect(refresh).toHaveBeenCalledOnce()
    expect(document.body.textContent).toContain("已为「白竹」取消报名")
  })

  it.each([false, true])("shows the complete small-round count and staff cancellation to an ordinary admin (matching=%s)", async (matching) => {
    await render({ matching, cancelled: true, total: 2 })
    expect(document.querySelector("h3")?.textContent).toContain("有效 1 人 · 已取消 1 人 · 共 2 份")
    if (!matching) await act(async () => document.querySelector("summary")!.click())
    expect(document.body.textContent).toContain("工作人员代取消")
    expect(document.body.textContent).toContain("2026-12-02 14:00（日本时间）")
    expect(document.body.textContent).not.toContain(row.message)
    expect(document.querySelector('button[aria-label="编辑问卷"]')).toBeNull()
    expect(document.body.textContent).not.toContain("导出 CSV")
  })

  it("keeps the cancelled status and reason visible when restoring at capacity fails", async () => {
    action.mockResolvedValue({ error: "本轮名额已满" })
    await render({ matching: true, cancelled: true, showRaw: true })
    expect(document.querySelector('button[aria-label="编辑问卷"]')).toBeNull()
    await click("恢复报名")
    await reason("核实之前误取消")
    await click("确认恢复报名")
    expect(action.mock.calls[0][0].operation).toBe("restore")
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("本轮名额已满")
    expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("核实之前误取消")
  })

  it("explains a frozen round and links directly to its matching session", async () => {
    await render({ matching: true, blocked: "本轮已进入匹配流程。" })
    expect(button("取消报名").disabled).toBe(true)
    expect(document.querySelector('a[href="/admin/matching/example"]')?.textContent).toContain("查看匹配方案")
    expect(action).not.toHaveBeenCalled()
  })
})
