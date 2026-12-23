import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ admin: vi.fn(), rpc: vi.fn() }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.admin }))
vi.mock("@/lib/activity-reviews/queries", () => ({ activityReviewRpc: mocks.rpc, activityReviewErrorCode: (error: unknown) => error instanceof Error ? error.message : "PEER_SAVE_FAILED" }))
import { fetchAdminNotPlayedQueue, fetchAdminSatisfactionOverview, fetchPendingNotPlayedCount, normalizeNotPlayedFilter, normalizeNotPlayedPage } from "./queries"

beforeEach(() => { vi.resetAllMocks(); mocks.admin.mockResolvedValue({ id: "admin" }) })

describe("cross-activity admin readers", () => {
  it("accepts only the two queue filters and a plain positive page", () => {
    expect([normalizeNotPlayedFilter("all"), normalizeNotPlayedFilter("exempt"), normalizeNotPlayedFilter(undefined)]).toEqual(["all", "pending", "pending"])
    expect(["3", "0", "-1", "1.5", "abc", "9999999", undefined, ["2"]].map(normalizeNotPlayedPage)).toEqual([3, 1, 1, 1, 1, 1, 1, 1])
  })
  it("reads the queue with a fixed page size after checking the administrator", async () => {
    mocks.rpc.mockResolvedValue({ rows: [], total: 0, page: 2, page_size: 30, pending_count: 0 })
    expect(await fetchAdminNotPlayedQueue("all", 2)).toEqual({ status: "ready", data: { rows: [], total: 0, page: 2, pageSize: 30, pendingCount: 0 } })
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("admin_list_activity_not_played", { p_status: "all", p_page: 2, p_page_size: 30 })
    mocks.admin.mockRejectedValueOnce(new Error("forbidden")); mocks.rpc.mockClear()
    await expect(fetchAdminSatisfactionOverview()).rejects.toThrow("forbidden")
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it("reports a database that is not upgraded yet instead of failing, but passes other errors on", async () => {
    mocks.rpc.mockRejectedValueOnce(new Error("PEER_UNAVAILABLE"))
    expect(await fetchAdminSatisfactionOverview()).toEqual({ status: "unavailable" })
    mocks.rpc.mockRejectedValueOnce(new Error("PEER_ADMIN_REQUIRED"))
    await expect(fetchAdminNotPlayedQueue("pending", 1)).rejects.toThrow("PEER_ADMIN_REQUIRED")
  })
  it("never lets the sidebar count break the layout", async () => {
    mocks.rpc.mockResolvedValueOnce(3)
    expect(await fetchPendingNotPlayedCount()).toBe(3)
    for (const value of [0, -1, "3", null, 1.5]) { mocks.rpc.mockResolvedValueOnce(value); expect(await fetchPendingNotPlayedCount()).toBe(0) }
    mocks.rpc.mockRejectedValueOnce(new Error("PEER_UNAVAILABLE"))
    expect(await fetchPendingNotPlayedCount()).toBe(0)
  })
})
