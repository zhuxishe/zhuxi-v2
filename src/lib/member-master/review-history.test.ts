import { describe, expect, it, vi } from "vitest"
import type { MemberAuditEvent } from "@/types"
import { actionKey, actorLabel, auditTitle, changedKeys, includesAudit, normalizeAuditFilter, reviewAction } from "./review-history"
import { normalizeMember360Response } from "@/lib/queries/member-center"
import { fetchReviewPage } from "@/lib/queries/member-review-history"

const rpc = vi.hoisted(() => vi.fn())
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }))
const decision: MemberAuditEvent = {
  id: 1, section: "application", action_type: "admin_section_update", actor_name: "测试甲", source: "admin",
  before_values: { status: "pending" }, after_values: { status: "rejected" },
}
const ignore = { section: "application_queue", action_type: "related_record_change", after_values: { ignored: true } }
const submitted = { action_type: "onboarding_submitted", section: "application", source: "onboarding" }
const step = { action_type: "onboarding_step_saved", section: "onboarding_step_3", source: "onboarding" }
const data = (audit: MemberAuditEvent[], total = audit.length) =>
  normalizeMember360Response({ member: { member_id: "fixture" }, audit, audit_total: total })

describe("member review history", () => {
  it("counts formal submissions once, preserving audit details and independent queue changes", async () => {
    const draft = Array.from({ length: 8 }, (_, i) => ({ id: i + 10, ...step }))
    const history = data([
      { ...decision, id: 5, before_values: { status: "rejected" }, after_values: { status: "rejected", interviewer: "test" } },
      decision, { id: 4, ...ignore }, { id: 3, ...submitted }, ...draft,
    ])
    const review = await fetchReviewPage(history, "review", 1)
    expect(review?.items.map(reviewAction)).toEqual(["拒绝申请", "忽略申请", "提交入会申请"])
    expect(review?.latest).toEqual(decision)
    expect((await fetchReviewPage(history, "all", 1))?.total).toBe(12)
    expect(actorLabel(submitted)).toBe("玩家本人")
    expect((await fetchReviewPage(history, "decisions", 1))?.items.map(reviewAction)).toEqual(["拒绝申请","忽略申请"])
    expect(includesAudit(submitted, "player")).toBe(true)
  })
  it.each([["approved", "通过申请"], ["pending", "恢复待审核"], ["inactive", "标记非活动"]])("describes transition to %s", (status, label) => {
    expect(reviewAction({ ...decision, before_values: { status: "rejected" }, after_values: { status } })).toBe(label)
  })
  it("distinguishes restoring decisions from restores without any status change", () => {
    expect(reviewAction({ ...decision, action_type: "admin_restore" })).toBe("纠正审批状态")
    expect(reviewAction({ ...decision, action_type: "admin_restore", before_values: decision.after_values })).toBeNull()
    expect(reviewAction({ ...decision, values_redacted: true })).toBeNull()
    expect(reviewAction({ ...decision, section: "legacy" })).toBeNull()
    expect(reviewAction({ ...decision, before_values: null })).toBeNull()
    expect(reviewAction({ ...ignore, after_values: { ignored: false } })).toBe("恢复待处理")
    const closed = { ...ignore, actor_name: "甲", after_values: { ignored: false, auto_closed: true } }
    expect(reviewAction(closed)).toBeNull()
    expect(actorLabel(closed)).toBe("系统")
    expect(auditTitle(closed, "")).toContain("自动结束")
  })
  it("filters account lifecycle separately from approvals and distinguishes missing actors", () => {
    const e = { action_type: "account_status_change", source: "admin", section: "lifecycle", after_values: {account_status: "suspended"} }
    expect(auditTitle(e, "")).toBe("暂停账号")
    expect(includesAudit(e,"account")).toBe(true)
    expect(includesAudit(e,"staff")).toBe(true)
    expect(includesAudit(e,"review")).toBe(false)
    expect(includesAudit(step,"player")).toBe(true)
    expect(includesAudit({source:"migration"},"system")).toBe(true)
    expect(actorLabel({})).toBe("操作人未记录")
    expect(actionKey({action:"profile_update"})).toBe("profile_update")
    expect(normalizeAuditFilter("__proto__")).toBe("all")
  })
  it("compares only changed fields, including missing vs null and false", () => {
    expect(changedKeys({a:null,b:[1],c:false,d:0},{b:[1],c:true,d:0})).toEqual(["a","c"])
  })
  it("reads earlier pages before filtering, rejects shifted or incomplete histories", async () => {
    const newer = Array.from({length:200}, (_,i) => ({ ...step,id:201-i }))
    const page = { member_id:"fixture", page:2, page_size:200, total:201, items:[decision] }
    rpc.mockResolvedValueOnce({data:page,error:null})
    const result = await fetchReviewPage(data(newer,201),"review",1)
    expect(result?.items).toEqual([decision])
    expect(rpc).toHaveBeenCalledWith("admin_list_member_audit",{p_page:2,p_page_size:200,p_member_id:"fixture"})
    rpc.mockResolvedValueOnce({data:{...page,total:202},error:null})
    expect(await fetchReviewPage(data(newer,201),"review",1)).toBeNull()
    expect(await fetchReviewPage(data([decision,decision]),"staff",1)).toBeNull()
  })
  it("clamps paging in a filtered set and returns correct counts",async()=>{
    const items=Array.from({length:43},(_,i)=>({...decision,id:i+1}))
    const page=await fetchReviewPage(data(items),"review",100)
    expect(page).toMatchObject({page:3,total:43,totalPages:3})
    expect(page?.items).toHaveLength(3)
  })
})
