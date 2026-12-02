import { beforeEach, describe, expect, it, vi } from "vitest"
import { manageRoundRegistration } from "./registration-actions"

const mocks = vi.hoisted(() => ({ admin: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.admin }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }))

const input = { roundId: "11111111-1111-4111-8111-111111111111", submissionId: "22222222-2222-4222-8222-222222222222",
  expectedUpdatedAt: "2026-12-02T00:00:00.123456+00:00", reason: "  玩家来信申请退出  ", operation: "cancel" as const }

describe("staff registration lifecycle action", () => {
  beforeEach(() => { vi.resetAllMocks() })

  it.each(["admin", "super_admin"])("authenticates %s and sends only the versioned status change to the RPC", async (role) => {
    mocks.admin.mockResolvedValue({ role })
    mocks.rpc.mockResolvedValue({ data: { id: input.submissionId, cancelled_at: "2026-12-02T01:00:00Z" }, error: null })
    await expect(manageRoundRegistration(input)).resolves.toEqual({ success: true })
    expect(mocks.rpc).toHaveBeenCalledWith("admin_manage_round_registration", { p_round_id: input.roundId, p_submission_id: input.submissionId,
      p_expected_updated_at: input.expectedUpdatedAt, p_reason: input.reason.trim(), p_operation: "cancel" })
    expect(mocks.admin.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[0])
    expect(mocks.revalidate).toHaveBeenCalledWith("/app", "layout")
  })

  it("allows an explicitly null legacy version and validates a restored receipt", async () => {
    mocks.rpc.mockResolvedValue({ data: { id: input.submissionId, cancelled_at: null } })
    expect(await manageRoundRegistration({ ...input, expectedUpdatedAt: null, operation: "restore" })).toEqual({ success: true })
    mocks.rpc.mockResolvedValue({ data: { id: input.submissionId, cancelled_at: "still cancelled" } })
    expect(await manageRoundRegistration({ ...input, operation: "restore" })).toHaveProperty("error")
  })

  it.each([{ roundId: "invalid" }, { submissionId: "" }, { reason: "短" }, { expectedUpdatedAt: undefined }, { operation: "delete" }])(
    "rejects invalid input before touching a record", async (invalid) => {
      expect(await manageRoundRegistration({ ...input, ...invalid } as typeof input)).toHaveProperty("error")
      expect(mocks.rpc).not.toHaveBeenCalled()
    })

  it.each([["ROUND_REGISTRATION_FROZEN", "匹配方案"], ["ROUND_REGISTRATION_FULL", "名额已满"], ["REGISTRATION_STATE_CHANGED", "刷新名单"]])(
    "preserves the service decision on %s", async (code, text) => {
      mocks.rpc.mockResolvedValue({ error: { message: code } })
      expect(await manageRoundRegistration(input)).toEqual({ error: expect.stringContaining(text), frozen: code.endsWith("_FROZEN") })
      expect(mocks.revalidate).not.toHaveBeenCalled()
    })

  it("never calls the lifecycle RPC for an unauthenticated player", async () => {
    mocks.admin.mockRejectedValue(new Error("redirect"))
    await expect(manageRoundRegistration(input)).rejects.toThrow("redirect")
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
