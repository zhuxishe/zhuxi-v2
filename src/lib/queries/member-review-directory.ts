import { requireAdmin } from "@/lib/auth/admin"
import { isReviewStatus, type ReviewStatus } from "@/lib/member-master/review-status"
import { createClient } from "@/lib/supabase/server"
import type { MemberDirectoryFilters, MemberDirectoryItem, MemberDirectoryPage } from "@/types/member-center"
import { buildMemberDirectoryRpcArgs, normalizeMemberDirectoryResponse } from "./member-center"
import { fetchLegacyReviewDirectory } from "./member-review-fallback"

export type ReviewDirectory = Omit<MemberDirectoryPage, "items"> & {
  items: (MemberDirectoryItem & { reviewStatus: ReviewStatus })[]
}
type ReviewClient = {
  rpc(op: "admin_list_member_review_directory", params: Record<string, unknown>):
    PromiseLike<{ data: unknown; error: { code?: string } | null }>
}

/** A missing function is the only reason to use the pre-migration read path. */
export async function readReviewDirectory(args: Record<string, unknown>) {
  await requireAdmin()
  const client = await createClient() as unknown as ReviewClient
  const { data, error } = await client.rpc("admin_list_member_review_directory", args)
  if (error?.code === "PGRST202") return null
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("无法读取申请状态，请刷新后重试")
  }
  return data as Record<string, unknown>
}

export async function fetchReviewDirectory(filters: MemberDirectoryFilters): Promise<ReviewDirectory> {
  const data = await readReviewDirectory(buildMemberDirectoryRpcArgs(filters))
  if (data === null) return fetchLegacyReviewDirectory(filters)
  const page = normalizeMemberDirectoryResponse(data, filters)
  const raw = data.items
  const expected = Math.min(page.pageSize, page.total - (page.page - 1) * page.pageSize)
  if (!Array.isArray(raw) || data.total !== page.total || data.page !== page.page || data.page_size !== filters.pageSize
    || !Number.isSafeInteger(page.total) || page.totalPages !== Math.ceil(page.total / page.pageSize)
    || raw.length !== expected || page.items.length !== expected || !Array.isArray(data.redacted_fields)
    || !Array.isArray(data.schools)) throw new Error("成员目录读取不完整，请刷新后重试")
  const items = page.items.map((member, index) => {
    const state: unknown = raw[index]?.review_status
    if (!isReviewStatus(state)) throw new Error("成员申请状态不完整，请刷新后重试")
    return { ...member, reviewStatus: state }
  })
  return { ...page, items }
}
