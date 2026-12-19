import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { EVAL_DIMENSIONS } from "@/lib/constants/interview"
import type { InterviewEvalFormData, InterviewEvaluationRow } from "@/types"
import { InterviewEvalForm } from "@/components/admin/InterviewEvalForm"
import { submitInterviewEval } from "./actions"

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), rpc: vi.fn(), revalidatePath: vi.fn() }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: mocks.requireAdmin }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const memberId = "member-id"
const version = "2026-12-01T12:00:00.123456+00:00"
const updatedAt = "2026-12-03T12:00:00.654321+00:00"
const evaluation = {
  ...Object.fromEntries(EVAL_DIMENSIONS.map(({ key }) => [key, 4])),
  risk_level: "low", risk_notes: "", interviewer_notes: "面试记录",
  attractiveness_score: 5, sexual_value_score: 5, interviewer: "其他人",
} as unknown as InterviewEvalFormData

describe("interview metadata", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.requireAdmin.mockResolvedValue({ id: "admin-id" })
    mocks.rpc.mockResolvedValue({ data: { member_id: memberId, updated_at: updatedAt }, error: null })
  })

  it.each(["2026-12-02", null])("renders the canonical date %s and distinct owner independently of evaluation creation", (date) => {
    const html = renderToStaticMarkup(createElement(InterviewEvalForm, {
      memberId, memberName: "测试成员", adminName: "评估人甲", interviewer: "负责人乙",
      initialInterviewDate: date, initialUpdatedAt: version, compositeScores: null,
      existing: { ...evaluation, created_at: "2026-12-09T18:00:00Z" } as InterviewEvaluationRow,
    }))
    expect(html).toContain(`value="${date ?? ""}"`)
    expect(html).not.toContain("2026-12-09")
    expect(html).toContain("负责人乙")
    expect(html).toContain("评估人甲")
  })

  it("keeps the existing shared scores and owner out of a single versioned evaluation write", async () => {
    expect(await submitInterviewEval(memberId, evaluation, undefined, "录入面试评估", version))
      .toEqual({ success: true, updatedAt })
    expect(mocks.rpc).toHaveBeenCalledOnce()
    const [name, args] = mocks.rpc.mock.calls[0]
    expect(name).toBe("admin_save_member_interview")
    expect(args.p_expected_updated_at).toBe(version)
    expect(args).not.toHaveProperty("p_date_change")
    expect(args.p_evaluation).not.toHaveProperty("attractiveness_score")
    expect(args.p_evaluation).not.toHaveProperty("sexual_value_score")
    expect(args.p_evaluation).not.toHaveProperty("interviewer")
    expect(args.p_evaluation.communication).toBe(4)
    expect(args.p_evaluation.interviewer_notes).toBe("面试记录")
    expect(Object.keys(args.p_evaluation)).toHaveLength(20)
  })

  it.each(["2026-12-01", null])("sends explicit date changes (%s) in the evaluation transaction", async (day) => {
    await submitInterviewEval(memberId, evaluation, day, "更正实际面试日期", version)
    expect(mocks.rpc).toHaveBeenCalledOnce()
    expect(mocks.rpc.mock.calls[0][1].p_date_change).toEqual({ interview_date: day })
  })

  it("does not issue writes for invalid date or version", async () => {
    for (const day of ["", "2026-02-29", "2026/01/03"]) {
      expect((await submitInterviewEval(memberId, evaluation, day, "改面试日期", version)).error).toContain("面试日期")
    }
    expect((await submitInterviewEval(memberId, evaluation, undefined, "录入面试评估", "")).error).toContain("版本")
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it("surfaces stale versions without falling back to a second write", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "MEMBER_MASTER_VERSION_CONFLICT" } })
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const result = await submitInterviewEval(memberId, evaluation, "2026-12-01", "更正面试日期", version)
      expect(result.error).toContain("刷新")
      expect(mocks.rpc).toHaveBeenCalledOnce()
      expect(mocks.revalidatePath).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})
