import { describe, expect, it } from "vitest"
import { missingNotPlayedNote, validateNotPlayed, validateNotPlayedDecision, validateSatisfaction } from "./validation"
import { activitySatisfactionCopy } from "./copy"
import { NOT_PLAYED_REASONS, SATISFACTION_TAGS } from "./constants"

const roundId = "10000000-0000-4000-8000-000000000001", memberId = "10000000-0000-4000-8000-000000000002"
const rating = { roundId, stars: 4, tags: ["atmosphere"], note: "", expectedVersion: 0 }
const skip = { roundId, reason: "schedule" as const, note: "", memberIds: [], expectedVersion: 0 }
const ten = "一二三四五六七八九十"

describe("activity satisfaction input", () => {
  it("accepts whole stars with optional known tags", () => {
    expect(validateSatisfaction(rating)).toBeNull()
    expect(validateSatisfaction({ ...rating, tags: [], note: "好".repeat(200) })).toBeNull()
  })
  it.each([0, 6, 4.5, Number.NaN])("rejects %s stars", (stars) => expect(validateSatisfaction({ ...rating, stars })).toBe("PEER_SATISFACTION_INVALID"))
  it("rejects unknown or repeated tags and an over-long note", () => {
    expect(validateSatisfaction({ ...rating, tags: ["price"] })).toBe("PEER_SATISFACTION_INVALID")
    expect(validateSatisfaction({ ...rating, tags: ["venue", "venue"] })).toBe("PEER_SATISFACTION_INVALID")
    expect(validateSatisfaction({ ...rating, note: "好".repeat(201) })).toBe("PEER_SATISFACTION_INVALID")
  })
  it("rejects a malformed round or version before any request", () => {
    expect(validateSatisfaction({ ...rating, roundId: "round" })).toBe("PEER_INVALID_INPUT")
    expect(validateSatisfaction({ ...rating, expectedVersion: -1 })).toBe("PEER_INVALID_INPUT")
  })
})

describe("not-played declaration input", () => {
  it("needs no explanation for scheduling trouble or a partner who gave notice", () => {
    expect(validateNotPlayed(skip)).toBeNull()
    expect(validateNotPlayed({ ...skip, reason: "other_notice" })).toBeNull()
  })
  it.each(["other_noshow", "self_notice", "self_noshow", "other"] as const)("%s needs ten characters", (reason) => {
    expect(validateNotPlayed({ ...skip, reason, note: ten.slice(0, 9) })).toBe("PEER_SATISFACTION_NOTE_REQUIRED")
    expect(validateNotPlayed({ ...skip, reason, note: `　 ${ten.slice(0, 9)} \n` })).toBe("PEER_SATISFACTION_NOTE_REQUIRED")
    expect(validateNotPlayed({ ...skip, reason, note: ten })).toBeNull()
  })
  it("counts down the missing characters only for reasons that need them", () => {
    expect(missingNotPlayedNote("self_notice", "临时加班")).toBe(6)
    expect(missingNotPlayedNote("schedule", "")).toBe(0)
    expect(missingNotPlayedNote(null, "")).toBe(0)
  })
  it("only lets a reason about other members name someone", () => {
    expect(validateNotPlayed({ ...skip, reason: "other_notice", memberIds: [memberId] })).toBeNull()
    expect(validateNotPlayed({ ...skip, memberIds: [memberId] })).toBe("PEER_INVALID_INPUT")
    expect(validateNotPlayed({ ...skip, reason: "other_notice", memberIds: [memberId, memberId] })).toBe("PEER_INVALID_INPUT")
    expect(validateNotPlayed({ ...skip, reason: "other_notice", memberIds: ["someone"] })).toBe("PEER_INVALID_INPUT")
  })
  it("rejects an unknown reason", () => expect(validateNotPlayed({ ...skip, reason: "weather" as never })).toBe("PEER_SATISFACTION_INVALID"))
})

describe("staff decision input", () => {
  const decision = { roundId, memberId, decision: "exempt" as const, expectedVersion: 1, reason: "已联系双方核实" }
  it("needs a known decision and an audit reason", () => {
    expect(validateNotPlayedDecision(decision)).toBeNull()
    expect(validateNotPlayedDecision({ ...decision, reason: "短" })).toBe("PEER_REASON_REQUIRED")
    expect(validateNotPlayedDecision({ ...decision, decision: "punish" as never })).toBe("PEER_INVALID_INPUT")
  })
})

describe("copy", () => {
  it.each(["zh", "ja"])("labels every tag and reason in %s", (locale) => {
    const copy = activitySatisfactionCopy(locale)
    for (const tag of Object.values(SATISFACTION_TAGS).flat()) expect(copy.tags[tag]).toBeTruthy()
    for (const size of ["pair", "group"] as const) for (const reason of NOT_PLAYED_REASONS) expect(copy.reasons[size][reason].label).toBeTruthy()
  })
  it("keeps the one-row question short enough for a phone", () => {
    for (const locale of ["zh", "ja"]) for (const kind of ["event", "matching"] as const) expect(Array.from(activitySatisfactionCopy(locale).ask[kind]).length).toBeLessThanOrEqual(8)
  })
})
