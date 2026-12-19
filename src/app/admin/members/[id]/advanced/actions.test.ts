import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { MemberAccountAdvancedEditor } from "@/components/admin/MemberAdvancedSectionEditors"
import { updateAdvancedMemberSectionAction } from "./actions"

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(), fetchMember360: vi.fn(), updateMemberSection: vi.fn(), revalidatePath: vi.fn(),
}))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.requireAdmin }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/lib/queries/member-center", () => ({
  fetchMember360: mocks.fetchMember360,
  updateMemberSection: mocks.updateMemberSection,
  memberCenterErrorMessage: () => "保存失败",
}))

const memberId = "20000000-0000-4000-8000-000000000001"
const version = "2026-12-09T09:10:11.123456+00:00"
const base = { memberId, section: "account" as const, reason: "核对资料后修改", expectedUpdatedAt: version }
const member = {
  member: { email: "contact@example.org", membershipType: "player", recordSource: "app", updatedAt: version },
  account: { authEmail: "auth@example.org", lineUserId: "line-user", wechatOpenid: null },
}

describe("advanced account editor", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.requireAdmin.mockResolvedValue({ role: "super_admin" })
    mocks.fetchMember360.mockResolvedValue(member)
    mocks.updateMemberSection.mockResolvedValue({})
  })

  it("renders the contact address with a separate clear action", () => {
    const html = renderToStaticMarkup(createElement(MemberAccountAdvancedEditor, {
      memberId, updatedAt: version, account: { email: member.member.email, auth_email: member.account.authEmail },
    }))
    expect(html).toContain('value="contact@example.org"')
    expect(html).not.toContain("auth@example.org")
    expect(html).toContain("清空业务联系邮箱")
  })

  it("rejects omitted or stale versions, multiple fields, and unchanged normalized values", async () => {
    for (const expectedUpdatedAt of [undefined, "", "2026-12-08T00:00:00Z"]) {
      expect((await updateAdvancedMemberSectionAction({ ...base, expectedUpdatedAt, payload: { email: "new@example.org" } })).success).toBe(false)
    }
    for (const payload of [
      { email: " Contact@Example.org " }, { membership_type: "player" }, { line_user_id: "line-user" },
      { wechat_openid: null }, { membership_type: "staff", email: "new@example.org" },
      { member_number: null }, { membership_type: "admin" },
    ]) {
      expect((await updateAdvancedMemberSectionAction({ ...base, payload })).success).toBe(false)
    }
    expect(mocks.updateMemberSection).not.toHaveBeenCalled()
  })

  it("refuses implicit clearing or intent for a different field", async () => {
    for (const email of [null, "", "  ", undefined]) {
      expect((await updateAdvancedMemberSectionAction({ ...base, payload: { email } })).success).toBe(false)
    }
    expect((await updateAdvancedMemberSectionAction({ ...base, payload: { email: null }, clearField: "user_id" })).success).toBe(false)
    expect((await updateAdvancedMemberSectionAction({ ...base, payload: { membership_type: null }, clearField: "membership_type" })).success).toBe(false)
    expect((await updateAdvancedMemberSectionAction({ ...base, payload: { wechat_openid: null }, clearField: "wechat_openid" })).success).toBe(false)
    expect(mocks.updateMemberSection).not.toHaveBeenCalled()
  })

  it("clears only the requested field and carries the reviewed version to the audited save", async () => {
    const payload = { email: null }
    expect(await updateAdvancedMemberSectionAction({ ...base, payload, clearField: "email" })).toEqual({ success: true })
    expect(mocks.updateMemberSection).toHaveBeenCalledWith({ ...base, payload })
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/admin/members/${memberId}`)
  })

  it("accepts real changes to the member contact email or membership type", async () => {
    for (const payload of [{ email: " Auth@example.org " }, { membership_type: "staff" }]) {
      expect(await updateAdvancedMemberSectionAction({ ...base, payload })).toEqual({ success: true })
    }
    expect(mocks.updateMemberSection).toHaveBeenNthCalledWith(1, { ...base, payload: { email: "auth@example.org" } })
    expect(mocks.updateMemberSection).toHaveBeenNthCalledWith(2, { ...base, payload: { membership_type: "staff" } })
  })

  it("prevents ordinary administrators from reading or changing advanced fields", async () => {
    mocks.requireAdmin.mockResolvedValue({ role: "admin" })
    expect((await updateAdvancedMemberSectionAction({ ...base, payload: { email: null }, clearField: "email" })).success).toBe(false)
    expect(mocks.fetchMember360).not.toHaveBeenCalled()
    expect(mocks.updateMemberSection).not.toHaveBeenCalled()
  })
})
