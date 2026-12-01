import { beforeEach, describe, expect, it, vi } from "vitest"
import { updatePublishedCaptain } from "./published-captain-service"

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.requireAdmin }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }))

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0")
const input = { sessionId: id(1), resultId: id(2), captainMemberId: id(3), publicationVersion: 2, expectedCaptainVersion: 4, reason: "调整本组活动队长" }

beforeEach(() => { vi.resetAllMocks() })
describe("a published captain correction", () => {
  it.each([null, id(3)])("updates only the reviewed group and its two player routes", async (captainMemberId) => {
    mocks.rpc.mockResolvedValue({ data: { result_id: input.resultId, publication_version: 2, captain_member_id: captainMemberId }, error: null })
    expect(await updatePublishedCaptain({ ...input, captainMemberId })).toEqual({ success: true })
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("admin_set_published_match_captain", {
      p_session_id: input.sessionId, p_result_id: input.resultId, p_expected_publication_version: 2,
      p_expected_captain_version: 4, p_captain_member_id: captainMemberId, p_reason: input.reason,
    })
    expect(mocks.revalidate.mock.calls).toEqual([[`/admin/matching/${input.sessionId}`], ["/app/matches"], [`/app/matches/${input.resultId}`]])
  })
  it("requires admin access and rejects a stale correction without reporting success", async () => {
    mocks.requireAdmin.mockRejectedValueOnce(new Error("denied"))
    await expect(updatePublishedCaptain(input)).rejects.toThrow("denied")
    expect(mocks.rpc).not.toHaveBeenCalled()
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "MATCH_CAPTAIN_STALE" } })
    expect((await updatePublishedCaptain(input)).error).toContain("已变化")
    expect(mocks.revalidate).not.toHaveBeenCalled()
  })
})
