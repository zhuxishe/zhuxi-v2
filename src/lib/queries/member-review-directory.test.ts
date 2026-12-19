import { beforeEach, describe, expect, it, vi } from "vitest"
import { fetchReviewDirectory } from "./member-review-directory"
import { fetchDashboardStats } from "./admin"
import { normalizeCurrentMemberDirectoryFilters } from "@/lib/member-master/current-member-directory"
import { memberReviewStatus, REVIEW_LABELS } from "@/lib/member-master/review-status"

const mocks = vi.hoisted(() => ({ admin: vi.fn(), rpc: vi.fn(), legacy: vi.fn(), service: vi.fn(), from: vi.fn() }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.admin }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc, from: mocks.from }) }))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.service }))
vi.mock("./member-center", async (original) => ({
  ...await original<typeof import("./member-center")>(), fetchMemberDirectory: mocks.legacy,
}))

const summary = { total: 11, pending: 2, ignored: 1, unsubmitted: 3, approved: 4, rejected: 1, inactive: 0 }
const pending = { status: "pending", profileStage: "submitted", onboardingStep: 4, hasIdentity: true, ignored: false }
const filters = { page: 1, pageSize: 50, accountStatus: "active", status: "ignored" }
const valid = {
  page: 1, page_size: 50, total_pages: 1, total: 1, redacted_fields: [], schools: [],
  items: [{ member_id: "a", status: "pending", review_status: "ignored" }],
}

describe("member review dashboard and directory", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.admin.mockResolvedValue({ role: "admin" })
  })

  it("uses the same seven labels and separate lifecycle across filters and the detail badge", () => {
    for (const status of [...Object.keys(REVIEW_LABELS), "unsubmitted"]) {
      expect(normalizeCurrentMemberDirectoryFilters({ status, accountStatus: "suspended" }))
        .toMatchObject({ status, accountStatus: "suspended" })
    }
    expect(memberReviewStatus({ ...pending, profileStage: "not_started" })).toBe("not_started")
    expect(memberReviewStatus({ ...pending, profileStage: "in_progress" })).toBe("in_progress")
    expect(memberReviewStatus({ ...pending, onboardingStep: 3 })).toBe("in_progress")
    expect(memberReviewStatus({ ...pending, hasIdentity: false })).toBe("in_progress")
    expect(memberReviewStatus({ ...pending, ignored: null })).toBeNull()
    expect(memberReviewStatus({ ...pending, ignored: true })).toBe("ignored")
    expect(memberReviewStatus({ ...pending, profileStage: "complete" })).toBe("pending")
    for (const status of ["inactive", "approved", "rejected"]) {
      expect(memberReviewStatus({ ...pending, status, ignored: true })).toBe(status)
    }
  })

  it("uses one summary snapshot and passes filters and pagination to the session RPC", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: summary }).mockResolvedValueOnce({ data: valid })
    expect(await fetchDashboardStats()).toEqual(summary)
    expect(mocks.rpc).toHaveBeenCalledWith("admin_list_member_review_directory", { p_summary: true })
    const result = await fetchReviewDirectory({ ...filters, schoolOrder: "count_desc", sort: "updated_desc", search: "学校" })
    expect(mocks.rpc).toHaveBeenCalledWith("admin_list_member_review_directory", expect.objectContaining({
      p_page: 1, p_page_size: 50, p_school_order: "count_desc", p_sort: "updated_desc", p_search: "学校", p_status: "ignored",
    }))
    expect(result.items).toMatchObject([{ memberId: "a", reviewStatus: "ignored" }])
    expect(mocks.service).not.toHaveBeenCalled()
  })

  it("does not report zero or fall back on rejection or inconsistent counts", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { ...summary, total: 99 } }).mockResolvedValueOnce({ error: { code: "42501" } })
    expect(await fetchDashboardStats()).toBeNull()
    expect(await fetchDashboardStats()).toBeNull()
    expect(mocks.service).not.toHaveBeenCalled()
    mocks.rpc.mockResolvedValueOnce({ data: { ...valid, items: [] } }).mockResolvedValueOnce({ error: { code: "42501" } })
    await expect(fetchReviewDirectory(filters)).rejects.toThrow()
    await expect(fetchReviewDirectory(filters)).rejects.toThrow()
    expect(mocks.legacy).not.toHaveBeenCalled()
  })

  it("reclassifies all raw pending pages before filtering an older directory", async () => {
    mocks.rpc.mockResolvedValue({ error: { code: "PGRST202" } })
    const items = Array.from({ length: 101 }, (_, index) => ({
      memberId: String(index), ...pending, schoolName: index === 100 ? "早稻田大学" : "其他",
    }))
    mocks.legacy.mockImplementation(({ page }) => ({
      page, pageSize: 100, totalPages: 2, total: items.length, items: items.slice((page - 1) * 100, page * 100),
      schools: [{ value: "早稻田大学" }, { value: "其他" }], redactedFields: ["auth_email"],
    }))
    const builder = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockImplementation((_field, ids: string[]) => ({
        ...builder,
        data: ids.map((id) => ({ id, member_identity: { member_id: id }, member_application_ignores: Number(id) % 2 ? null : { member_id: id } })),
      })),
    }
    mocks.from.mockReturnValue(builder)
    const result = await fetchReviewDirectory({ ...filters, schools: ["早稲田大学"], schoolOrder: "count_desc", page: 2 })
    expect(result).toMatchObject({
      total: 1, page: 1, totalPages: 1, redactedFields: ["auth_email"], items: [{ memberId: "100", reviewStatus: "ignored" }],
      schools: [{ value: "早稻田大学", count: 1 }, { value: "其他", count: 50 }],
    })
  })
})
