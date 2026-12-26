import { describe, expect, it, vi } from "vitest"
import { fetchCommunityMemberProfileMetrics, fetchMyParticipatedActivities, fetchMyPeerActivities, fetchMyProfileSummary } from "./queries"

const rpc = vi.hoisted(() => vi.fn())
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }))

describe("player compatibility mapping", () => {
  it.each([
    ["locked", "pending", null, null],
    ["accumulating", "published", 5, null],
    ["published", "pending", 4.7, null],
    ["published", "published", null, null],
    ["published", "published", 5.1, null],
    ["published", "published", 4.7, 4.7],
    [undefined, "published", 5, 5],
    [undefined, "pending", 5, null],
  ])("maps %s / %s / %s identically on both RPCs", async (state, status, score, expected) => {
    rpc.mockResolvedValue({
      data: {
        level: 1, compatibility_score: score, compatibility_status: status, compatibility_state: state, activity_count: 67,
        internal_note: "private", score_source: "manual", reviewer_count: 30,
      },
      error: null,
    })
    const profiles = await Promise.all([fetchMyProfileSummary(), fetchCommunityMemberProfileMetrics("community-id")])
    for (const profile of profiles) {
      expect(profile).toMatchObject({
        compatibilityScore: expected, compatibilityState: state, activityCount: 67,
        compatibilityStatus: expected === null ? "pending" : "published",
      })
      expect(JSON.stringify(profile)).not.toMatch(/private|manual|reviewer_count/)
    }
  })

  it.each([["locked", 7, null], ["accumulating", 2, null], ["published", 0, 4.5]] as const)(
    "takes activity count from the server even if the score state is %s", async (state, count, score) => {
      rpc.mockResolvedValue({ data: { level: 1, compatibility_state: state, compatibility_score: score,
        compatibility_status: score ? "published" : "pending", activity_count_basis: "participated", activity_count: count,
        reviewer_count: 1, rated_activity_count: 1 }, error: null })
      const expected = { compatibilityState: state, compatibilityScore: score, activityCount: count, activityCountBasis: "participated" }
      for (const profile of [await fetchMyProfileSummary(), await fetchCommunityMemberProfileMetrics("other")]) {
        expect(profile).toMatchObject(expected)
        expect(JSON.stringify(profile)).not.toMatch(/rated_activity_count|reviewer_count/)
      }
    },
  )

  it("loads participation records for the current player only and drops non-public fields", async () => {
    const activity = { id: "2", title: "秋季迎新派对", activity_date: "2026-10-10" }
    rpc.mockResolvedValueOnce({ data: [{ ...activity, member_id: "private", reviewer_count: 1, score: 4 }], error: null })
    await expect(fetchMyParticipatedActivities()).resolves.toEqual([activity])
    expect(rpc).toHaveBeenLastCalledWith("get_my_participated_activities", undefined)
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "denied" } })
    await expect(fetchMyParticipatedActivities()).rejects.toMatchObject({ code: "PROFILE_REQUEST_FAILED" })
  })

  it("reads only the current player's rated activities without requesting or exposing review details", async () => {
    const activity = { id: "event", title: "周末活动", activity_date: "2026-12-16" }
    rpc.mockResolvedValueOnce({ data: [{ ...activity, comment: "private", score: 5, reviewer_id: "hidden" }], error: null })
    await expect(fetchMyPeerActivities()).resolves.toEqual([activity])
    expect(rpc).toHaveBeenLastCalledWith("get_my_peer_activities", undefined)
    rpc.mockResolvedValueOnce({ data: [], error: null })
    await expect(fetchMyPeerActivities()).resolves.toEqual([])
  })

  it("distinguishes errors and invalid results from an empty activity list", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "denied" } })
    await expect(fetchMyPeerActivities()).rejects.toMatchObject({ code: "PROFILE_REQUEST_FAILED" })
    rpc.mockResolvedValueOnce({ data: [{ id: "event", title: "周末" }], error: null })
    await expect(fetchMyPeerActivities()).rejects.toMatchObject({ code: "PROFILE_RESPONSE_INVALID" })
  })
})
