import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ member: vi.fn(), ignore: vi.fn(), history: vi.fn() }))
vi.mock("./member-center", () => ({ fetchMember360: mocks.member }))
vi.mock("./member-review-history", () => ({ fetchReviewIgnore: mocks.ignore, fetchReviewPage: mocks.history }))
import { getDecisionConflict } from "./member-approval-conflict"

const data = {
  member: { memberId: "fixture", status: "rejected", profileStage: "submitted", onboardingStep: 4 },
  account: { accountStatus: "active", anonymizedAt: null }, identity: {},
}
const decision = {
  action_type: "admin_section_update", source: "admin", section: "application", reason: "示例内部记录",
  created_at: "2026-12-02T02:00:00Z", actor_name: "测试管理员", before_values: { status: "pending" }, after_values: { status: "rejected" },
}
describe("approval conflict summary", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.member.mockResolvedValue(data)
    mocks.history.mockResolvedValue({ latest: decision })
    mocks.ignore.mockResolvedValue(null)
  })
  it("shows only a matching decision summary with Tokyo time", async () => {
    expect(await getDecisionConflict("fixture")).toEqual({ status: "已拒绝",
      details: { actor: "测试管理员", time: "2026-12-02 11:00", reason: "示例内部记录" } })
  })
  it("never substitutes an unrelated, unchanged or redacted decision", async () => {
    for (const patch of [{ after_values: { status: "approved" } }, { before_values: { status: "rejected" } },
      { values_redacted: true }, { anonymized_subject: true }]) {
      mocks.history.mockResolvedValueOnce({ latest: { ...decision, ...patch } })
      expect(await getDecisionConflict("fixture")).toEqual({ status: "已拒绝" })
    }
  })
  it("ignores earlier decisions after a new ignore", async () => {
    mocks.member.mockResolvedValue({ ...data, member: { ...data.member, status: "pending" } })
    mocks.ignore.mockResolvedValue({ actor_name: "工作人员", ignored_at: decision.created_at, reason: "等待补充资料" })
    expect(await getDecisionConflict("fixture")).toEqual({ status: "已忽略",
      details: { actor: "工作人员", time: "2026-12-02 11:00", reason: "等待补充资料" } })
    expect(mocks.history).not.toHaveBeenCalled()
  })
  it("fails closed for anonymization, hidden member, inactive account or read error", async () => {
    mocks.member.mockResolvedValueOnce({ ...data, account: { accountStatus: "active", anonymizedAt: "yesterday" } })
      .mockResolvedValueOnce({ ...data, account: null }).mockResolvedValueOnce({ ...data, account: { accountStatus: "suspended" } })
      .mockRejectedValueOnce(new Error("blocked"))
    for (let i = 0; i < 4; i++) expect(await getDecisionConflict("fixture")).toEqual({})
    expect(mocks.ignore).not.toHaveBeenCalled()
    expect(mocks.history).not.toHaveBeenCalled()
  })
})
