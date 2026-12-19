import { createClient } from "@/lib/supabase/server"
import type { Member360, MemberAuditEvent, MemberAuditPage } from "@/types"
import { includesAudit, isReviewDecision, type AuditFilter } from "@/lib/member-master/review-history"
import { fetchMemberAudit } from "./member-center"

export interface ReviewIgnore {
  ignored_at: string
  actor_name: string
  reason: string
}

/** undefined means the write token could not be verified. Never interpret failure as not ignored. */
export async function fetchReviewIgnore(memberId: string): Promise<ReviewIgnore | null | undefined> {
  try {
    const client = await createClient()
    const { data, error } = await client.from("member_application_ignores")
      .select("ignored_at,actor_name,reason").eq("member_id", memberId).maybeSingle()
    if (error || (data && !data.ignored_at)) return undefined
    return data
  } catch {
    return undefined
  }
}

export type ReviewPage = MemberAuditPage & { latest: MemberAuditEvent | null }

const CHUNK = 200

/** The 360 RPC already includes the first 200 permission-filtered events in descending order.
 * Complete the stream on the server before slicing. Never show a partial decision count.
 */
async function visibleEvents(data: Member360) {
  const memberId = data.member.memberId
  if (!data.audit) throw new Error("Missing audit")
  const events = [...data.audit]
  if (events.length < data.auditTotal && events.length !== CHUNK) throw new Error("Incomplete audit")
  for (let page = 2; events.length < data.auditTotal; page++) {
    const part = await fetchMemberAudit({ memberId, page, pageSize: CHUNK })
    if (part.memberId !== memberId || part.total !== data.auditTotal || part.page !== page ||
        part.items.length !== Math.min(CHUNK, data.auditTotal - events.length)) throw new Error("Audit changed")
    events.push(...part.items)
  }
  if (events.length !== data.auditTotal || new Set(events.map((e) => String(e.id ?? e.event_id))).size !== events.length) {
    throw new Error("Inconsistent audit")
  }
  return events
}

export async function fetchReviewPage(data: Member360, filter: AuditFilter, requested: number): Promise<ReviewPage | null> {
  const memberId = data.member.memberId
  const pageSize = filter === "review" ? 20 : 50
  try {
    // Unfiltered deep pages do not need to scan earlier records.
    if (filter === "all" && data.auditTotal > CHUNK) {
      const page = Math.max(1, Math.min(requested, Math.ceil(data.auditTotal / pageSize)))
      const result = await fetchMemberAudit({ memberId, page, pageSize })
      if (result.memberId !== memberId || result.total !== data.auditTotal) return null
      return { ...result, latest: null }
    }
    const items = (await visibleEvents(data)).filter((event) => includesAudit(event, filter))
    const totalPages = Math.ceil(items.length / pageSize)
    const page = Math.max(1, Math.min(requested, totalPages))
    return {
      memberId, page, pageSize, total: items.length, totalPages, redactedFields: [],
      items: items.slice((page - 1) * pageSize, page * pageSize),
      latest: filter === "review" ? items.find(isReviewDecision) ?? null : null,
    }
  } catch {
    return null
  }
}
