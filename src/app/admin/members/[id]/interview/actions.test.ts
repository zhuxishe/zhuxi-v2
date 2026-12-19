import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(), fetchMember360: vi.fn(), rpc: vi.fn(), revalidatePath: vi.fn(),
}))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.requireAdmin }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock("@/lib/queries/member-center", () => ({
  fetchMember360: mocks.fetchMember360,
  MemberCenterRpcError: class extends Error { constructor(name: string, error: Error) { super(name + error.message) } },
  memberCenterErrorMessage: () => "保存失败",
}))

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }))
const expected = { status: "pending", updatedAt: "2026-12-01T01:00:00.123456Z", ignoredAt: null }

import { updateMemberStatus } from "./actions"

const submitted = {
  member: { status: "pending", recordSource: "app", profileStage: "submitted", onboardingStep: 4 },
  identity: {
    full_name: "测试玩家", gender: "other", age_range: "20-24", nationality: "中国", current_city: "东京",
    hobby_tags: ["音乐"], activity_type_tags: ["桌游"], personality_self_tags: ["温和"],
  },
}

describe("administrator approval action", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.requireAdmin.mockResolvedValue({ id: "admin-id" })
    mocks.fetchMember360.mockResolvedValue(submitted)
    mocks.rpc.mockImplementation(async (_name: string, args: { p_status: string }) => ({
      data: { member_id: "canonical-member", section: "application", event_id: 12, updated_at: "2026-12-01T01:00:01Z", data: { status: args.p_status } },
      error: null,
    }))
  })

  it("re-reads the canonical member and blocks stale UI approval of an unfinished draft", async () => {
    mocks.fetchMember360.mockResolvedValue({
      ...submitted, member: { ...submitted.member, profileStage: "in_progress", onboardingStep: 1 },
    })
    const result = await updateMemberStatus("canonical-member", "approved", "面试复核通过", expected)
    expect(result.error).toContain("尚未提交资料")
    expect(mocks.fetchMember360).toHaveBeenCalledWith("canonical-member")
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it("blocks an approval if the identity has gone missing", async () => {
    mocks.fetchMember360.mockResolvedValue({ ...submitted, identity: null })
    expect((await updateMemberStatus("canonical-member", "approved", "面试复核通过", expected)).error).toContain("必填资料不完整")
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it("approves a complete submitted registration and refreshes player and admin views", async () => {
    expect(await updateMemberStatus("canonical-member", "approved", "面试复核通过", expected)).toEqual({ success: true })
    expect(mocks.rpc).toHaveBeenCalledWith("admin_decide_member_application", {
      p_member_id: "canonical-member", p_status: "approved", p_reason: "面试复核通过",
      p_expected_status: "pending", p_expected_updated_at: expected.updatedAt, p_expected_ignored_at: null,
    })
    for (const path of ["/admin", "/admin/members", "/admin/members/canonical-member", "/app", "/app/profile"]) {
      expect(mocks.revalidatePath).toHaveBeenCalledWith(path)
    }
  })

  it("keeps rejection available without granting approval to an incomplete draft", async () => {
    expect(await updateMemberStatus("canonical-member", "rejected", "申请暂未通过", expected)).toEqual({ success: true })
    expect(mocks.fetchMember360).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledOnce()
  })

  it("allows re-approval of an older complete profile under the database compatibility exemption", async () => {
    mocks.fetchMember360.mockResolvedValue({
      member: { status: "rejected", recordSource: "line", profileStage: "complete", onboardingStep: 0 },
      identity: null,
    })
    expect(await updateMemberStatus("canonical-member", "approved", "历史成员复核", { ...expected, status: "rejected" })).toEqual({ success: true })
    expect(mocks.rpc).toHaveBeenCalledOnce()
  })

  it("uses the displayed ignore token, preserves conflicts, and fails closed on missing evidence", async () => {
    const ignoredAt = "2026-12-01T01:00:00.123457+00:00"
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "MEMBER_DECISION_VERSION_CONFLICT" } })
    expect((await updateMemberStatus("canonical-member", "rejected", "核对拒绝申请", { ...expected, ignoredAt })).error).toContain("重新核对")
    expect(mocks.rpc).toHaveBeenCalledWith("admin_decide_member_application", expect.objectContaining({ p_expected_ignored_at: ignoredAt }))
    expect((await updateMemberStatus("canonical-member", "rejected", "核对拒绝申请", { ...expected, updatedAt: "" })).error).toContain("版本")
    expect(mocks.rpc).toHaveBeenCalledOnce()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })
})
