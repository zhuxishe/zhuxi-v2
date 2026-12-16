import { describe, expect, it } from "vitest"
import { activityCommentLength, missingCommentLength, requiredCommentCopy } from "./comment"
import { activityReviewErrorMessage } from "./copy"
import { mapReviewSettings } from "./mappers"
import { parseRegistrationReviewGate } from "@/lib/registration-review-gate/types"

const nineteen = "字".repeat(19)

describe("required activity comments", () => {
  it("counts code points and ignores outer whitespace", () => {
    expect(activityCommentLength("　\n 很开心😀 \n")).toBe(4)
    expect(missingCommentLength(`  ${nineteen}　`, 20)).toBe(1)
    expect(missingCommentLength(`${nineteen}字`, 20)).toBe(0)
    expect(missingCommentLength("　".repeat(30), 20)).toBe(20)
    expect(missingCommentLength("")).toBe(0)
  })
  it("reads the requirement from the activity and treats an older database as optional", () => {
    expect(mapReviewSettings({ comment_min_length: 20 }).commentMinLength).toBe(20)
    expect(mapReviewSettings({ comment_min_length: 0 }).commentMinLength).toBeUndefined()
    expect(mapReviewSettings({}).commentMinLength).toBeUndefined()
  })
  it("provides the approved wording and a distinct server error", () => {
    expect(requiredCommentCopy("zh", 20).placeholder).toBe("请写下本次与这位玩家相处或活动中的感受、建议（20 字以上）")
    expect(requiredCommentCopy("ja", 20).placeholder).toContain("20文字以上")
    expect(activityReviewErrorMessage("PEER_COMMENT_TOO_SHORT", "zh")).toContain("字数不够")
    expect(activityReviewErrorMessage("PEER_COMMENT_INVALID", "zh")).toContain("最多 500 字")
  })
  it("marks only the blocking activities that need a comment", () => {
    const base = { round_name: "活动", purpose: "registration", ended_at: "2026-12-20T00:00:00Z" }
    const row = (n: number, extra = {}) => {
      const round_id = `30000000-0000-0000-0000-00000000000${n}`
      return { ...base, round_id, review_href: `/app/matches/rounds/${round_id}/reviews`, ...extra }
    }
    const { blockers } = parseRegistrationReviewGate({ blockers: [row(1, { comment_min_length: 20 }), row(2, { comment_min_length: 0 }), row(3)] })
    expect(blockers.map(blocker => blocker.comment_min_length)).toEqual([20, undefined, undefined])
  })
})
