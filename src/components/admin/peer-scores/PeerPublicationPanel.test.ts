// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AdminPeerPublication } from "@/types/admin-peer-publication"

const save = vi.hoisted(() => vi.fn())
vi.mock("@/app/admin/peer-scores/actions", () => ({ savePeerPublication: save }))
import { PeerPublicationPanel } from "./PeerPublicationPanel"

const memberId = "10000000-0000-4000-8000-000000000001"
const base: AdminPeerPublication = {
  member_id: memberId, state: "published", score: 4.5, mode: "auto", manual_score: null,
  auto_score: 4.5, published_at: "2026-12-25T18:00:00Z", version: 1, history: [],
}
let root: Root

beforeEach(() => {
  save.mockReset().mockResolvedValue({ success: true })
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById("root")!)
})
afterEach(async () => { await act(async () => root.unmount()) })

async function render(changes: Partial<AdminPeerPublication> = {}) {
  await act(async () => root.render(createElement(PeerPublicationPanel, { publication: { ...base, ...changes } })))
}
async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(item => item.textContent === label)
  expect(button).toBeDefined()
  await act(async () => button!.click())
}
function field(name: string) { return document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)! }

describe("super admin publication management", () => {
  it.each(["locked", "accumulating"] as const)("does not permit an initial publication or manual bypass in %s", async state => {
    await render({ state, score: null, auto_score: null, published_at: null, version: 0 })
    expect(document.body.textContent).toContain(state === "locked" ? "未开放" : "累积中")
    expect(document.querySelector("button")).toBeNull()
  })
  it("requires a reason, previews the exact change and only saves after explicit confirmation", async () => {
    await render()
    await click("手动调整")
    field("score").value = "4.2"
    field("reason").value = "太短"
    await click("预览调整")
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("操作原因")
    field("reason").value = " 已经核实原因 "
    field("note").value = "内部备注"
    await click("预览调整")
    expect(document.body.textContent).toContain("4.2 分（手动指定）")
    expect(save).not.toHaveBeenCalled()
    await click("返回修改")
    field("score").value = "4.1"
    await click("预览调整")
    await click("确认保存")
    expect(save).toHaveBeenCalledWith({ memberId, mode: "manual", score: 4.1, version: 1, reason: "已经核实原因", note: "内部备注" })
    expect(document.body.textContent).toContain("已保存")
  })
  it("surfaces conflicting saves without losing an unsaved reason", async () => {
    save.mockResolvedValueOnce({ success: false, error: "请刷新页面" })
    await render({ mode: "manual", score: 4.1, manual_score: 4.1, version: 2 })
    await click("暂停公开")
    expect(document.body.textContent).toContain("本次暂停将取消手动分")
    field("reason").value = "等待重新核对"
    await click("预览调整")
    expect(document.body.textContent).toContain("累积中（暂停公开）")
    await click("确认保存")
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ mode: "paused", score: null, version: 2 }))
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("请刷新页面")
    expect(field("reason").value).toBe("等待重新核对")
    expect(document.body.textContent).not.toContain("已保存")
  })
  it("discards a stale preview if an updated version arrives during editing", async () => {
    await render()
    await click("手动调整")
    field("score").value = "4.4"
    field("reason").value = "更新前的原因"
    await click("预览调整")
    await render({ score: 4.3, auto_score: 4.3, version: 2 })
    expect(document.body.textContent).not.toContain("确认保存")
    expect(save).not.toHaveBeenCalled()
  })
  it("displays the audit trail, and resumes the automatic score after a pause", async () => {
    await render({ mode: "paused", state: "accumulating", score: null, version: 3, history: [{
      actor: "管理员甲", created_at: "2026-12-26T02:00:00Z", reason: "核对期间暂停", note: "已联系",
      before_mode: "manual", before_score: 4.1, after_mode: "paused", after_score: null,
    }] })
    expect(document.body.textContent).toContain("管理员甲")
    expect(document.body.textContent).toContain("手动指定 4.1 分 → 暂停公开")
    expect(document.body.textContent).toContain("2026-12-26 11:00")
    expect(document.body.textContent).toContain("已联系")
    expect(document.querySelectorAll("button")).toHaveLength(1)
    await click("恢复自动发布")
    field("reason").value = "重新核对完毕"
    await click("预览调整")
    expect(document.body.textContent).toContain("4.5 分（自动发布）")
    await click("确认保存")
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ mode: "auto", score: null, version: 3 }))
  })
})
