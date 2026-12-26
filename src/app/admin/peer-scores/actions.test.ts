import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ auth: vi.fn(), db: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.auth }))
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.db }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }))
import { savePeerPublication } from "./actions"

const memberId = "10000000-0000-4000-8000-000000000001"
const change = { memberId, mode: "manual" as const, score: 4.2, reason: "  核对活动评分  ", note: "  内部信息  ", version: 2 }

describe("manual peer publication server action", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.auth.mockResolvedValue({ role: "super_admin" })
    mocks.db.mockResolvedValue({ rpc: mocks.rpc })
    mocks.rpc.mockResolvedValue({ error: null })
  })
  it("denies ordinary admins before opening a database connection", async () => {
    mocks.auth.mockResolvedValueOnce({ role: "admin" })
    expect(await savePeerPublication(change)).toMatchObject({ success: false, error: expect.stringContaining("超级管理员") })
    expect(mocks.db).not.toHaveBeenCalled()
  })
  it("rejects invalid versions, IDs, scores, modes, reasons and oversized notes", async () => {
    for (const input of [{ memberId: "x" }, { version: -1 }, { version: 0.5 }, { score: null }, { score: 4.55 }, { score: 0.9 },
      { score: 5.1 }, { score: NaN }, { mode: "auto" }, { mode: "invalid" }, { mode: "paused" }, { note: "中".repeat(2001) },
      { reason: "   短   " }, { reason: "长".repeat(501) }]) {
      expect(await savePeerPublication({ ...change, ...input } as typeof change)).toMatchObject({ success: false })
    }
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it.each(["manual", "paused", "auto"] as const)("writes only the selected publication fields for %s and refreshes all affected pages", async mode => {
    const score = mode === "manual" ? 4.2 : null
    expect(await savePeerPublication({ ...change, mode, score })).toEqual({ success: true })
    expect(mocks.rpc).toHaveBeenCalledWith("admin_set_peer_publication", {
      p_member_id: memberId, p_mode: mode, p_score: score, p_version: 2, p_reason: "核对活动评分", p_note: "内部信息",
    })
    for (const path of ["/admin/peer-scores", `/admin/peer-scores/${memberId}`, `/admin/members/${memberId}`, "/app", "/app/profile"]) {
      expect(mocks.refresh).toHaveBeenCalledWith(path)
    }
    expect(mocks.refresh).toHaveBeenCalledWith("/app/community/profile/[memberId]", "page")
  })
  it.each([["PEER_PUBLICATION_CONFLICT", "已有更新"], ["PEER_NOT_PUBLISHED", "尚未公开"], ["UNKNOWN", "保存失败"]])("isolates %s errors", async (message, expected) => {
    mocks.rpc.mockResolvedValueOnce({ error: { message } })
    expect(await savePeerPublication(change)).toMatchObject({ success: false, error: expect.stringContaining(expected) })
    expect(mocks.refresh).not.toHaveBeenCalled()
  })
})
