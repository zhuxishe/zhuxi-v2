import { describe, expect, it } from "vitest"
import type { RoundRecord } from "@/types"
import type { MatchingRunRecord } from "./run-lifecycle"
import { registrationManagementBlock, MATCHING_REGISTRATION_FROZEN } from "./admin-registration-management"

const round: RoundRecord = { id: "round", round_name: "活动", purpose: "registration", status: "closed",
  activity_start: "2026-12-10", activity_end: "2026-12-10", survey_start: "2026-11-01", survey_end: "2026-12-01" }
const before = "2026-12-09T14:59:59.999Z"
const run = (status: MatchingRunRecord["status"]) => ({ status } as MatchingRunRecord)

describe("administrative registration boundary shown on the roster", () => {
  it("allows a correction after the signup deadline until the activity starts, including a JST date-only event", () => {
    expect(registrationManagementBlock(round, [], false, before)).toBeNull()
    expect(registrationManagementBlock(round, [], false, "2026-12-09T15:00:00Z")).toContain("活动已开始")
    const timed = { ...round, content_config: { eventStart: "2026-12-10T09:00:00Z" } }
    expect(registrationManagementBlock(timed, [], false, "2026-12-10T08:59:59Z")).toBeNull()
    expect(registrationManagementBlock(timed, [], false, "2026-12-10T09:00:00Z")).toContain("活动已开始")
  })

  it("blocks running and recoverable jobs, current sessions, and completed rounds", () => {
    const matching = { ...round, purpose: "matching" }
    for (const status of ["running", "failed"] as const) {
      expect(registrationManagementBlock(matching, [run(status)], false, before)).toBe(MATCHING_REGISTRATION_FROZEN)
    }
    expect(registrationManagementBlock(matching, [], true, before)).toBe(MATCHING_REGISTRATION_FROZEN)
    expect(registrationManagementBlock({ ...matching, status: "matched" }, [], false, before)).toBe(MATCHING_REGISTRATION_FROZEN)
    expect(registrationManagementBlock(matching, [run("abandoned"), run("succeeded")], false, before)).toBeNull()
    expect(registrationManagementBlock({ ...matching, status: "draft" }, [], false, before)).toContain("当前轮次状态")
  })
})
