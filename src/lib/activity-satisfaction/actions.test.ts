import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ player: vi.fn(), admin: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }))
vi.mock("@/lib/auth/player", () => ({ requirePlayer: mocks.player }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.admin }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }))
vi.mock("@/lib/activity-reviews/queries", () => ({ activityReviewRpc: mocks.rpc, activityReviewErrorCode: (error: unknown) => error instanceof Error ? error.message : "PEER_SAVE_FAILED" }))
import { declareActivityNotPlayedAction, saveActivitySatisfactionAction } from "@/app/app/matches/rounds/[roundId]/reviews/satisfaction-actions"
import { decideActivityNotPlayedAction } from "@/app/admin/activity-reviews/satisfaction-actions"

const roundId = "10000000-0000-4000-8000-000000000001", memberId = "10000000-0000-4000-8000-000000000002"
const state = { enabled: true, kind: "matching", can_submit: true, can_declare_not_played: true, group: [], record: null, review_exempt: false }
beforeEach(() => { vi.resetAllMocks(); mocks.player.mockResolvedValue({ memberId: "self" }); mocks.admin.mockResolvedValue({ id: "admin" }); mocks.rpc.mockResolvedValue(state) })

describe("player satisfaction actions", () => {
  it("saves a star tap with a trimmed note and leaves the review debt caches alone", async () => {
    const result = await saveActivitySatisfactionAction({ roundId, stars: 5, tags: ["script"], note: " 好玩 ", expectedVersion: 0 })
    expect(result.success).toBe(true)
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("player_save_activity_satisfaction", { p_round_id: roundId, p_stars: 5, p_tags: ["script"], p_note: "好玩", p_expected_version: 0 })
    expect(mocks.revalidate).not.toHaveBeenCalledWith("/app/matching/survey")
  })
  it("refreshes the review debt when a rating replaces a not-played declaration", async () => {
    await saveActivitySatisfactionAction({ roundId, stars: 3, tags: [], note: "", expectedVersion: 2, replacesNotPlayed: true })
    expect(mocks.revalidate).toHaveBeenCalledWith("/app/matching/survey")
  })
  it("rejects invalid stars before any request", async () => {
    expect(await saveActivitySatisfactionAction({ roundId, stars: 6, tags: [], note: "", expectedVersion: 0 })).toEqual({ error: "PEER_SATISFACTION_INVALID" })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it("declares not played and refreshes the review debt", async () => {
    await declareActivityNotPlayedAction({ roundId, reason: "other_noshow", note: "约好后对方一直没有出现", memberIds: [memberId], expectedVersion: 1 })
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("player_declare_activity_not_played", { p_round_id: roundId, p_reason: "other_noshow", p_note: "约好后对方一直没有出现", p_member_ids: [memberId], p_expected_version: 1 })
    expect(mocks.revalidate).toHaveBeenCalledWith("/app", "layout")
  })
  it("requires an explanation before any request", async () => {
    expect(await declareActivityNotPlayedAction({ roundId, reason: "self_noshow", note: "忘了", memberIds: [], expectedVersion: 0 })).toEqual({ error: "PEER_SATISFACTION_NOTE_REQUIRED" })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it("returns the database refusal and requires a signed-in player", async () => {
    mocks.rpc.mockRejectedValueOnce(new Error("PEER_SATISFACTION_CLOSED"))
    expect(await saveActivitySatisfactionAction({ roundId, stars: 5, tags: [], note: "", expectedVersion: 0 })).toEqual({ error: "PEER_SATISFACTION_CLOSED" })
    mocks.player.mockRejectedValueOnce(new Error("login redirect"))
    await expect(declareActivityNotPlayedAction({ roundId, reason: "schedule", note: "", memberIds: [], expectedVersion: 0 })).rejects.toThrow("login redirect")
  })
})

describe("staff decision action", () => {
  it("confirms a declaration with an audit reason", async () => {
    expect(await decideActivityNotPlayedAction({ roundId, memberId, decision: "exempt", expectedVersion: 1, reason: " 已联系双方核实 " })).toEqual({ success: true })
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("admin_decide_activity_not_played", { p_round_id: roundId, p_member_id: memberId, p_decision: "exempt", p_expected_version: 1, p_reason: "已联系双方核实" })
  })
  it("needs an administrator and a reason", async () => {
    expect(await decideActivityNotPlayedAction({ roundId, memberId, decision: "rejected", expectedVersion: 1, reason: "短" })).toEqual({ error: "PEER_REASON_REQUIRED" })
    expect(mocks.rpc).not.toHaveBeenCalled()
    mocks.admin.mockRejectedValueOnce(new Error("forbidden"))
    await expect(decideActivityNotPlayedAction({ roundId, memberId, decision: "exempt", expectedVersion: 1, reason: "已联系双方核实" })).rejects.toThrow("forbidden")
  })
})
