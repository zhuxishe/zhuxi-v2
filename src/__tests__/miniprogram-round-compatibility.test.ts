import { beforeEach, describe, expect, it, vi } from "vitest"
import { supportsMiniRoundContent, selectCompatibleMiniRound, miniSubmissionRevision } from "../../packages/miniprogram/src/lib/round-compatibility"
import { getMiniSurveyRoundError, miniSurveySubmitError } from "../../packages/miniprogram/src/pages/survey/survey-submit"
import type { MiniOpenRound } from "../../packages/miniprogram/src/lib/round-state"
const { query } = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock("../../packages/miniprogram/src/lib/supabase", () => ({ supabaseQuery: query }))
import { fetchMiniOpenRound, fetchMiniSubmission } from "../../packages/miniprogram/src/lib/open-round"
import { fetchMiniRoundCapacity } from "../../packages/miniprogram/src/lib/round-capacity"
import { saveMiniMatchingSurvey } from "../../packages/miniprogram/src/pages/survey/save-matching-survey"

const now = new Date("2026-09-29T00:00:00Z")
const legacy: MiniOpenRound = { id: "matching", round_name: "匹配", status: "open", survey_start: "2026-09-28T00:00:00Z", survey_end: "2026-09-30T00:00:00Z" }

describe("mini-program matching compatibility", () => {
  beforeEach(() => query.mockReset())

  it("continues to accept the original schema and default matching config", () => {
    expect(supportsMiniRoundContent(legacy)).toBe(true)
    expect(supportsMiniRoundContent({ purpose: "matching", content_config: {} })).toBe(true)
    expect(supportsMiniRoundContent({ purpose: "matching", content_config: { questions: [], modules: { interests: true, social: true, message: true } } })).toBe(true)
  })

  it.each(["registration", "announcement"])("excludes %s", (purpose) => {
    expect(supportsMiniRoundContent({ purpose })).toBe(false)
  })

  it.each(["interests", "social", "message"])("excludes disabled %s modules", (key) => {
    expect(supportsMiniRoundContent({ content_config: { modules: { [key]: false } } })).toBe(false)
  })

  it("excludes custom questions and malformed content", () => {
    expect(supportsMiniRoundContent({ content_config: { questions: [{ id: "q1", required: false }] } })).toBe(false)
    expect(supportsMiniRoundContent({ content_config: { questions: "invalid" } })).toBe(false)
    expect(supportsMiniRoundContent({ content_config: [] })).toBe(false)
  })

  it("finds a compatible matching round after expired, future and incompatible rounds", () => {
    const rounds = [{ ...legacy, id: "expired", survey_end: now.toISOString() }, { ...legacy, id: "future", survey_start: "2026-10-01T00:00:00Z" }, { ...legacy, id: "party", purpose: "registration" }, { ...legacy, id: "custom", content_config: { questions: [{}] } }, legacy]
    expect(selectCompatibleMiniRound(rounds, now)?.id).toBe("matching")
  })

  it("queries the active time window and excludes deleted activities before selecting", async () => {
    query.mockResolvedValueOnce([{ ...legacy, purpose: "announcement" }, { ...legacy, config_revision: 7 }])
    expect((await fetchMiniOpenRound(now))?.config_revision).toBe(7)
    expect(query).toHaveBeenCalledWith("match_rounds", expect.objectContaining({ select: "*", status: "eq.open", deleted_at: "is.null", survey_start: `lte.${now.toISOString()}`, survey_end: `gt.${now.toISOString()}` }))
  })

  it("does not let a full page of incompatible rounds hide a later compatible one", async () => {
    query.mockResolvedValueOnce(Array.from({ length: 100 }, (_, index) => ({ ...legacy, id: String(index), purpose: "announcement" }))).mockResolvedValueOnce([legacy])
    expect((await fetchMiniOpenRound(now))?.id).toBe("matching")
    expect(query).toHaveBeenNthCalledWith(2, "match_rounds", expect.objectContaining({ offset: "100" }))
  })

  it("includes the loaded revision only when the schema supports it", () => {
    expect(miniSubmissionRevision(undefined)).toEqual({})
    expect(miniSubmissionRevision(0)).toEqual({ config_revision: 0 })
    expect(miniSubmissionRevision(7)).toEqual({ config_revision: 7 })
  })

  it("rejects a changed revision instead of replacing the loaded revision", () => {
    expect(getMiniSurveyRoundError({ ...legacy, status: "open", config_revision: 7 }, now, 7)).toBeNull()
    expect(getMiniSurveyRoundError({ ...legacy, status: "open", config_revision: 8 }, now, 7)).toContain("当前输入仍保留")
    expect(getMiniSurveyRoundError({ ...legacy, status: "open", config_revision: 0 }, now)).toContain("内容已更新")
  })

  it("sends a versioned matching update for active forms and only rejoins from a loaded cancellation", async () => {
    const existing = { id: "answer", updated_at: "2026-09-29T08:00:00.123456Z" }
    const answers = { message: "saved answer" }
    await saveMiniMatchingSurvey("round", 2, "member", existing, answers)
    const args = { method: "POST", body: { p_round_id: "round", p_submission_id: existing.id,
      p_expected_updated_at: existing.updated_at, p_config_revision: 2, p_answers: answers } }
    expect(query).toHaveBeenLastCalledWith("rpc/save_my_matching_submission", {}, args)
    await saveMiniMatchingSurvey("round", 2, "member", { ...existing, cancelled_at: existing.updated_at }, answers)
    expect(query).toHaveBeenLastCalledWith("rpc/rejoin_my_matching_submission", {}, args)
    query.mockRejectedValueOnce(new Error("MATCHING_SUBMISSION_CHANGED"))
    await expect(saveMiniMatchingSurvey("round", 2, "member", existing, answers)).rejects.toThrow("MATCHING_SUBMISSION_CHANGED")
    expect(query).toHaveBeenCalledTimes(3)
  })

  it("limits form reads to the player's own answers and tolerates a pre-staff-cancellation schema", async () => {
    query.mockRejectedValueOnce(new Error("column match_round_submissions.cancelled_by_staff does not exist"))
      .mockResolvedValueOnce([{ id: "answer", cancelled_at: null }])
    expect(await fetchMiniSubmission({ ...legacy, config_revision: 2 }, "member", true)).toEqual({ id: "answer", cancelled_at: null })
    expect(query).toHaveBeenCalledTimes(2)
    for (const [, params] of query.mock.calls) {
      expect(params).toMatchObject({ member_id: "eq.member", round_id: "eq.matching" })
      expect(params.select).not.toMatch(/\*|audit_reason/)
    }
    query.mockRejectedValueOnce(new Error("permission denied"))
    await expect(fetchMiniSubmission(legacy, "member", true)).rejects.toThrow("permission denied")
  })

  it("only uses the legacy save when the old server lacks versioned writes, never for rejoining", async () => {
    const missing = new Error("Could not find the function public.save_my_matching_submission in the schema cache")
    query.mockRejectedValueOnce(missing).mockResolvedValueOnce({})
    await saveMiniMatchingSurvey("round", 2, "member", { id: "old" }, {})
    expect(query).toHaveBeenLastCalledWith("match_round_submissions", { on_conflict: "round_id,member_id" },
      { method: "POST", body: { round_id: "round", member_id: "member", config_revision: 2 } })
    query.mockReset().mockRejectedValueOnce(missing)
    await expect(saveMiniMatchingSurvey("round", 2, "member", { id: "old", cancelled_at: now.toISOString() }, {})).rejects.toThrow()
    expect(query).toHaveBeenCalledOnce()
  })

  it("blocks a new custom question or deadline reached during filling", () => {
    expect(getMiniSurveyRoundError({ ...legacy, status: "open", content_config: { questions: [{ id: "q1" }] } }, now)).toContain("网页版")
    expect(getMiniSurveyRoundError({ ...legacy, status: "open", survey_end: now.toISOString() }, now)).toBe("当前轮次已截止")
    expect(getMiniSurveyRoundError({ ...legacy, status: "open", survey_start: "2026-10-01T00:00:00Z" }, now)).toBe("当前轮次尚未开放")
  })

  it("rejects a deleted activity even if a stale response still labels it open", () => {
    const deleted = { ...legacy, status: "open", deleted_at: now.toISOString() }
    expect(selectCompatibleMiniRound([deleted], now)).toBeNull()
    expect(getMiniSurveyRoundError(deleted, now)).toBe("当前轮次不存在")
  })

  it("explains database races without resetting form state", () => {
    expect(miniSurveySubmitError("ROUND_REGISTRATION_FULL")).toContain("报名人数已满，当前输入仍保留")
    expect(miniSurveySubmitError("ROUND_CONFIG_CHANGED")).toContain("当前输入仍保留")
    expect(miniSurveySubmitError("MEMBER_MASTER_SUBMISSION_ROUND_CLOSED")).toContain("当前输入仍保留")
  })

  it("keeps legacy rounds unlimited on unmigrated servers and propagates other read errors", async () => {
    query.mockRejectedValueOnce(new Error("Could not find the function public.get_round_registration_capacities(p_round_ids) in the schema cache"))
    await expect(fetchMiniRoundCapacity("matching")).resolves.toBeNull()
    query.mockRejectedValueOnce(new Error("Network unavailable"))
    await expect(fetchMiniRoundCapacity("matching")).rejects.toThrow("Network unavailable")
  })
})
