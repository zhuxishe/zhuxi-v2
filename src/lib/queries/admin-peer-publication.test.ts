import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ auth: vi.fn(), db: vi.fn(), rpc: vi.fn() }))
vi.mock("@/lib/auth/admin", () => ({ requireSuperAdmin: mocks.auth }))
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.db }))
import { fetchAdminPeerPublication, normalizeAdminPeerPublication } from "./admin-peer-publication"

const memberId = "10000000-0000-4000-8000-000000000001"
const row = {
  member_id: memberId, mode: "manual", state: "published", score: 4.2, manual_score: 4.2, auto_score: 4.5,
  published_at: "2026-12-25T18:00:00Z", version: 2, history: [{
    before_mode: "auto", after_mode: "manual", before_score: 4.5, after_score: 4.2,
    created_at: "2026-12-26T05:00:00Z", actor: "管理员", reason: "已核对评价", note: "内部备注",
  }],
}

describe("admin published score query", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.db.mockResolvedValue({ rpc: mocks.rpc })
  })
  it("reads the specific member through a super-admin session and copies only the approved data", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ ...row, extra: 1, history: [{ ...row.history[0], extra: 2 }] }], error: null })
    expect(await fetchAdminPeerPublication(memberId)).toEqual(row)
    expect(mocks.rpc).toHaveBeenCalledWith("admin_peer_publications", { p_member_ids: [memberId] })
    mocks.auth.mockRejectedValueOnce(new Error("denied"))
    await expect(fetchAdminPeerPublication(memberId)).rejects.toThrow("denied")
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })
  it("never invents a state for an unauthorized, unavailable or ambiguous read", async () => {
    for (const response of [{ error: { code: "42501" } }, { data: [] }, { data: [row, row] }]) {
      mocks.rpc.mockResolvedValueOnce(response)
      expect(await fetchAdminPeerPublication(memberId)).toBeNull()
    }
  })
  it("rejects scores in hidden states, malformed versions, histories and unrelated members", () => {
    for (const invalid of [{ state: "locked" }, { mode: "paused" }, { score: null }, { score: 4.55 }, { history: [null] },
      { version: "1" }, { member_id: "someone-else" }, { mode: "initial" }, { published_at: "x" }]) {
      expect(() => normalizeAdminPeerPublication({ ...row, ...invalid }, memberId)).toThrow("信息无效")
    }
  })
})
