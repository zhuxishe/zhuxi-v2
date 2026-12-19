import { requireAdmin } from "@/lib/auth/admin"
import { memberReviewStatus } from "@/lib/member-master/review-status"
import { createClient } from "@/lib/supabase/server"
import type { MemberDirectoryFilters, MemberDirectoryPage } from "@/types/member-center"
import { fetchMemberDirectory } from "./member-center"
import type { ReviewDirectory } from "./member-review-directory"
import universities from "@/data/universities.json"

const failure = "成员目录已变化或读取不完整，请刷新后重试"

function exists(value: unknown) {
  return Array.isArray(value) ? value.length > 0 : Boolean(value)
}

// Retain the original session-bound directory's redaction and sorting during staged deployment.
async function classifyPage(page: MemberDirectoryPage): Promise<ReviewDirectory> {
  const ids = page.items.filter((item) => item.status === "pending").map((item) => item.memberId)
  const facts = new Map<string, { ignored: boolean; hasIdentity: boolean }>()
  if (ids.length) {
    const client = await createClient()
    const { data, error } = await client.from("members")
      .select("id,member_identity(member_id),member_application_ignores(member_id)")
      .in("id", ids).eq("status", "pending").eq("record_scope", "current").eq("is_test", false)
    if (error || !data || data.length !== ids.length) throw new Error(failure)
    for (const row of data) {
      if (row.member_identity === undefined || row.member_application_ignores === undefined) throw new Error(failure)
      facts.set(row.id, { ignored: exists(row.member_application_ignores), hasIdentity: exists(row.member_identity) })
    }
  }
  const items = page.items.map((member) => {
    const reviewStatus = memberReviewStatus({ ...member, ...facts.get(member.memberId) })
    if (!reviewStatus) throw new Error(failure)
    return { ...member, reviewStatus }
  })
  return { ...page, items }
}

function schoolName(value: string) {
  const alias = value.trim().toLowerCase()
  if (["东京工业大学", "東京工業大学", "東京工业大学", "东京工業大学", "institute of science tokyo"].includes(alias)) return "东京科学大学"
  return universities.find((item) => Object.values(item).some((v) => v?.toLowerCase() === alias))?.zh ?? value.trim()
}

export async function fetchLegacyReviewDirectory(filters: MemberDirectoryFilters): Promise<ReviewDirectory> {
  await requireAdmin()
  const status = filters.status ?? "all"
  if (["all", "approved", "rejected", "inactive"].includes(status)) {
    const page = await fetchMemberDirectory(filters)
    const last = Math.max(1, page.totalPages)
    return classifyPage(filters.page > last ? await fetchMemberDirectory({ ...filters, page: last }) : page)
  }

  // All five derived filters are subsets of raw pending. Classify the entire cohort
  // before computing school counts, applying school selections and taking a page.
  const base: MemberDirectoryFilters = {
    ...filters, status: "pending", page: 1, pageSize: 100, schools: [],
    schoolOrder: filters.schoolOrder === "count_desc" ? "name_asc" : filters.schoolOrder,
  }
  const first = await classifyPage(await fetchMemberDirectory(base))
  const all = [...first.items]
  for (let page = 2; page <= first.totalPages; page++) {
    const next = await classifyPage(await fetchMemberDirectory({ ...base, page }))
    if (next.total !== first.total) throw new Error(failure)
    all.push(...next.items)
  }
  if (all.length !== first.total || new Set(all.map((item) => item.memberId)).size !== first.total) throw new Error(failure)
  const matches = all.filter(({ reviewStatus }) => status === "unsubmitted"
    ? reviewStatus === "not_started" || reviewStatus === "in_progress" : reviewStatus === status)
  const counts = new Map<string, number>()
  for (const { schoolName: name } of matches) counts.set(name ?? "", (counts.get(name ?? "") ?? 0) + 1)
  const schools = first.schools.map(({ value }) => ({ value, count: counts.get(value) ?? 0 })).filter(({ count }) => count > 0)
  const selected = new Set(filters.schools?.map(schoolName))
  const list = matches.filter((item) => selected.size === 0 || selected.has(item.schoolName ?? ""))
  if (filters.schoolOrder === "count_desc") {
    const score = (name: string | null) => name ? counts.get(name) ?? 0 : 0
    list.sort((a, b) => score(b.schoolName) - score(a.schoolName))
  }
  const totalPages = Math.ceil(list.length / filters.pageSize)
  const page = Math.min(filters.page, Math.max(1, totalPages))
  const items = list.slice((page - 1) * filters.pageSize, page * filters.pageSize)
  return { ...first, page, pageSize: filters.pageSize, schools, total: list.length, totalPages, items }
}
