import { beforeEach, describe, expect, it, vi } from "vitest"
import { filterMiniActivitiesByMember, normalizeMiniActivities } from "../../packages/miniprogram/src/pages/profile/profile-activities"
import { loadProfileActivities } from "../../packages/miniprogram/src/pages/profile/load-profile-activities"

const query = vi.hoisted(() => vi.fn())
vi.mock("../../packages/miniprogram/src/lib/supabase", () => ({ supabaseQuery: query }))

beforeEach(() => { query.mockReset() })

describe("mini profile activities helpers", () => {
  it("normalizes recent activities for display", () => {
    const result = normalizeMiniActivities([
      { id: "a1", title: "周末剧本局", location: "高田马场", activity_date: "2026-04-12" },
      { id: "a2", title: "", location: null, activity_date: "2026-04-01T10:00:00Z" },
    ])

    expect(result).toEqual([
      { id: "a1", title: "周末剧本局", location: "高田马场", activityDate: "2026-04-12" },
      { id: "a2", title: "未命名活动", location: "地点待补充", activityDate: "2026-04-01" },
    ])
  })

  it("filters rows by participant id before display", () => {
    const result = filterMiniActivitiesByMember([
      { id: "a1", title: "周末剧本局", location: "高田马场", activity_date: "2026-04-12", participant_ids: ["m1", "m2"] },
      { id: "a2", title: "别人的活动", location: "池袋", activity_date: "2026-04-10", participant_ids: ["m3"] },
    ], "m1")

    expect(result).toEqual([
      { id: "a1", title: "周末剧本局", location: "高田马场", activityDate: "2026-04-12" },
    ])
  })
})

describe("mini profile activity sources", () => {
  const summary = { member_id: "m1", activity_count: 67, compatibility_state: "published" }
  const legacy = { id: "old", title: "旧活动", participant_ids: ["m1"], location: "池袋", activity_date: "2026-05-01" }

  it("uses only the authenticated no-argument RPCs and the full count for approved players", async () => {
    query.mockResolvedValueOnce(summary).mockResolvedValueOnce([
      { id: "r1", title: "年度活动", activity_date: "2026-12-25", reviewer_id: "hidden", score: 4 },
    ])
    await expect(loadProfileActivities("m1", true, 900)).resolves.toEqual({
      count: 67, rated: true, rows: [{ id: "r1", title: "年度活动", activityDate: "2026-12-25", location: "" }],
    })
    expect(query.mock.calls).toEqual([
      ["rpc/get_my_profile_summary", {}, { method: "POST", body: {} }],
      ["rpc/get_my_peer_activities", {}, { method: "POST", body: {} }],
    ])
  })

  it("does not use the old count when no rating exists", async () => {
    query.mockResolvedValueOnce({ ...summary, compatibility_state: "locked", activity_count: 0 }).mockResolvedValueOnce([])
    await expect(loadProfileActivities("m1", true, 8)).resolves.toEqual({ count: 0, rated: true, rows: [] })
  })

  it("does not fall back to old records or another member on failures", async () => {
    query.mockResolvedValueOnce(summary).mockRejectedValueOnce(new Error("not authorized"))
    await expect(loadProfileActivities("m1", true, 9)).resolves.toEqual({ count: 67, rated: true, rows: null })
    query.mockResolvedValueOnce({ ...summary, member_id: "m2" })
    await expect(loadProfileActivities("m1", true, 9)).rejects.toThrow("Invalid member summary")
    expect(query).toHaveBeenCalledTimes(3)
  })

  it.each([true, false])("supports unmigrated and non-approved profiles (approved %s)", async approved => {
    if (approved) query.mockResolvedValueOnce({ member_id: "m1", activity_count: 8 })
    query.mockResolvedValueOnce([legacy])
    await expect(loadProfileActivities("m1", approved, 8)).resolves.toMatchObject({
      count: 8, rated: false, rows: [{ id: "old", location: "池袋" }],
    })
    expect(query).toHaveBeenCalledTimes(approved ? 2 : 1)
    expect(query).toHaveBeenLastCalledWith("activity_records", expect.any(Object))
  })
})
