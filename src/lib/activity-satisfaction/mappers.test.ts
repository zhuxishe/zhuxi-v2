import { describe, expect, it } from "vitest"
import { mapAdminSatisfaction, mapSatisfactionState } from "./mappers"

describe("satisfaction state mapping", () => {
  it("shows no card for an activity without the rating or before the migration", () => {
    expect(mapSatisfactionState({ enabled: false })).toBeNull()
    expect(mapSatisfactionState(null)).toBeNull()
    expect(mapSatisfactionState({ enabled: true, kind: "announcement" })).toBeNull()
  })
  it("maps a rated record", () => {
    expect(mapSatisfactionState({ enabled: true, kind: "event", can_submit: true, can_declare_not_played: false, group: [], review_exempt: false,
      record: { outcome: "rated", stars: 4, tags: ["venue"], note: "好", reason: null, named_member_ids: [], decision: null, version: 2, updated_at: "2027-01-01T00:00:00Z" } }))
      .toEqual({ kind: "event", canSubmit: true, canDeclareNotPlayed: false, group: [], reviewExempt: false,
        record: { outcome: "rated", stars: 4, tags: ["venue"], note: "好", reason: null, namedMemberIds: [], decision: null, version: 2, updatedAt: "2027-01-01T00:00:00Z" } })
  })
  it("maps a not-played record with its group and staff decision", () => {
    const state = mapSatisfactionState({ enabled: true, kind: "matching", can_submit: true, can_declare_not_played: true, review_exempt: true,
      group: [{ member_id: "m2", full_name: "林晓", nickname: null }],
      record: { outcome: "not_played", stars: null, tags: [], note: "", reason: "schedule", named_member_ids: ["m2"], decision: "exempt", version: 3, updated_at: "" } })
    expect(state?.group).toEqual([{ memberId: "m2", fullName: "林晓", nickname: null }])
    expect(state?.record).toMatchObject({ outcome: "not_played", stars: null, reason: "schedule", namedMemberIds: ["m2"], decision: "exempt" })
    expect(state?.reviewExempt).toBe(true)
  })
})

describe("admin satisfaction mapping", () => {
  const base = { enabled: true, kind: "matching", can_view_names: false, participant_count: 6, rated_count: 2, average: "4.50", low_count: 0,
    distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 }, tags: [{ tag: "script", praise_count: 2, improve_count: 0 }] }
  it("returns nothing when the activity does not collect ratings", () => expect(mapAdminSatisfaction({ enabled: false })).toBeNull())
  it("keeps opinions anonymous unless the database supplied the member", () => {
    const data = mapAdminSatisfaction({ ...base, ratings: [{ stars: 5, tags: ["script"], note: "好" }], not_played: [] })
    expect(data?.average).toBe(4.5)
    expect(data?.ratings).toEqual([{ stars: 5, tags: ["script"], note: "好" }])
    const named = mapAdminSatisfaction({ ...base, can_view_names: true, ratings: [{ stars: 5, tags: [], note: "", member_id: "m1", full_name: "林晓", updated_at: "t" }], not_played: [] })
    expect(named?.ratings[0]).toEqual({ stars: 5, tags: [], note: "", memberId: "m1", fullName: "林晓", updatedAt: "t" })
  })
  it("maps declarations and drops a row with an unknown reason", () => {
    const row = { member_id: "m1", full_name: "林晓", nickname: null, reason: "other_noshow", note: "约好后没有出现", result_id: "r", named: ["陈一"],
      group: [{ full_name: "陈一", declared: false }], status: "pending", decision_reason: null, decided_by_name: null, decided_at: null, version: 1, updated_at: "t" }
    const data = mapAdminSatisfaction({ ...base, average: null, ratings: [], not_played: [row, { ...row, reason: "weather" }] })
    expect(data?.average).toBeNull()
    expect(data?.notPlayed).toEqual([{ memberId: "m1", fullName: "林晓", nickname: null, reason: "other_noshow", note: "约好后没有出现", resultId: "r", named: ["陈一"],
      group: [{ fullName: "陈一", declared: false }], status: "pending", decisionReason: null, decidedByName: null, decidedAt: null, version: 1, updatedAt: "t" }])
  })
})

import { mapAdminNotPlayedQueue, mapAdminSatisfactionOverview } from "./mappers"

describe("cross-activity admin mapping", () => {
  const row = { round_id: "r1", round_name: "一月匹配", is_test: false, member_id: "m1", full_name: "林晓", nickname: null, reason: "schedule", note: "", result_id: "x",
    named: [], group: [{ full_name: "陈一", declared: false }], status: "reviewed", decision_reason: null, decided_by_name: null, decided_at: null, version: 1, updated_at: "t" }
  it("keeps the activity on queue rows and the reviewed status", () => {
    const queue = mapAdminNotPlayedQueue({ rows: [row], total: 31, page: 2, page_size: 30, pending_count: 4 })
    expect(queue).toMatchObject({ total: 31, page: 2, pageSize: 30, pendingCount: 4 })
    expect(queue.rows[0]).toMatchObject({ roundId: "r1", roundName: "一月匹配", isTest: false, memberId: "m1", status: "reviewed" })
  })
  it("reads an empty or malformed queue as empty", () => {
    expect(mapAdminNotPlayedQueue(null)).toEqual({ rows: [], total: 0, page: 1, pageSize: 30, pendingCount: 0 })
  })
  it("maps overview rows and drops an unknown activity type", () => {
    const base = { round_id: "r1", round_name: "冬日市集", is_test: true, ended_at: "2027-01-10T10:00:00Z", closes_at: null, participant_count: 40, rated_count: 22, average: "4.36", low_count: 2, not_played_count: 0, pending_count: 0 }
    expect(mapAdminSatisfactionOverview({ activities: [{ ...base, kind: "event" }, { ...base, kind: "announcement" }, { ...base, round_id: "r2", kind: "matching", average: null, rated_count: 0 }] })).toEqual([
      { roundId: "r1", roundName: "冬日市集", kind: "event", isTest: true, endedAt: "2027-01-10T10:00:00Z", closesAt: null, participantCount: 40, ratedCount: 22, average: 4.36, lowCount: 2, notPlayedCount: 0, pendingCount: 0 },
      { roundId: "r2", roundName: "冬日市集", kind: "matching", isTest: true, endedAt: "2027-01-10T10:00:00Z", closesAt: null, participantCount: 40, ratedCount: 0, average: null, lowCount: 2, notPlayedCount: 0, pendingCount: 0 },
    ])
  })
})
