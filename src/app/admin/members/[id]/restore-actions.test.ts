import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.requireAdmin }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }))
import { previewMemberAuditAction, restoreMemberAuditAction } from "./restore-actions"

const memberId = "11111111-1111-4111-8111-111111111111"
const updatedAt = "2026-12-02T01:01:01.012345+00:00"
const input = { memberId, eventId: 7, updatedAt, reason: "申请恢复测试", token: "a".repeat(64), confirmed: true }

describe("full section restore", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.requireAdmin.mockResolvedValue({ role: "super_admin" })
  })

  it("requires super admin, an exact preview version and explicit additional confirmation", async () => {
    mocks.requireAdmin.mockResolvedValueOnce({ role: "admin" }).mockResolvedValueOnce({ role: "admin" })
    expect((await previewMemberAuditAction(input)).success).toBe(false)
    for (const patch of [{}, { confirmed: false }, { token: "" }, { updatedAt: "today" }, { eventId: -1 }, { reason: "X" }]) {
      expect((await restoreMemberAuditAction({ ...input, ...patch })).success).toBe(false)
    }
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it("binds the preview to the exact member and event, retaining target nulls", async () => {
    const changes = [{ field: "interviewer", current: "later", target: null }]
    const data = { member_id: memberId, event_id: "7", updated_at: updatedAt, token: input.token,
      section: "application", ends_ignore: true, changes }
    mocks.rpc.mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: { ...data, event_id: "8" } })
    expect(await previewMemberAuditAction(input)).toMatchObject({ success: true, preview: { updatedAt, endsIgnore: true, changes } })
    expect((await previewMemberAuditAction(input)).success).toBe(false)
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it("does not fall back to a legacy write on conflict, missing migration or unconfirmed response", async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { message: "MEMBER_RESTORE_VERSION_CONFLICT" } })
      .mockResolvedValueOnce({ error: { code: "PGRST202", message: "missing" } }).mockResolvedValueOnce({ data: {} })
    for (let i = 0; i < 3; i++) expect((await restoreMemberAuditAction(input)).success).toBe(false)
    expect(mocks.rpc).toHaveBeenCalledTimes(3)
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it("refreshes both queues after confirming the exact restored event", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { member_id: memberId, event_id: 11, updated_at: updatedAt, restored_from_event_id: 7 } })
    expect(await restoreMemberAuditAction(input)).toEqual({ success: true })
    expect(mocks.rpc).toHaveBeenCalledWith("admin_restore_member_section_checked", {
      p_member_id: memberId, p_event_id: 7, p_reason: input.reason, p_expected_updated_at: updatedAt,
      p_preview_token: input.token, p_confirm_full: true,
    })
    expect(mocks.refresh).toHaveBeenCalledWith("/admin/members/pending")
    expect(mocks.refresh).toHaveBeenCalledWith(`/admin/members/${memberId}`)
  })
})
