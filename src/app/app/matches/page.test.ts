// Gate interactions are covered separately; these tests verify participation composition and destinations.
vi.mock("@/components/player/MatchingSurveyLink", async () => {
  const { createElement } = await import("react")
  return { MatchingSurveyLink: ({ children, ...props }: import("react").ComponentProps<"a">) => createElement("a", props, children) }
})
import { renderToReadableStream } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PlayerParticipationRecord } from "@/types/player-participation"
import type { ActivityReviewRound } from "@/lib/activity-reviews/types"

const mocks = vi.hoisted(() => ({
  matches: [] as Record<string, unknown>[],
  history: [] as Record<string, unknown>[],
  participation: [] as PlayerParticipationRecord[],
  reviewedIds: new Set<string>(),
  participationQuery: vi.fn(),
  roundsQuery: vi.fn(),
  groupQuery: vi.fn(),
  reviewRounds: [] as ActivityReviewRound[],
  publications: [] as import("@/lib/matching/publication-display").MatchingPublication[],
  captainVersions: new Map<string, number>(),
}))
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key, getLocale: async () => "zh" }))
vi.mock("next-intl", () => ({ useLocale: () => "zh", useTranslations: () => (key: string) => key }))
vi.mock("@/lib/auth/player", () => ({ requirePlayer: async () => ({ memberId: "self" }) }))
vi.mock("@/lib/queries/matching", () => ({ fetchPlayerMatches: async () => mocks.matches }))
vi.mock("@/lib/queries/player-history", () => ({ fetchPlayerMatchHistory: async () => mocks.history }))
vi.mock("@/lib/queries/reviews", () => ({ fetchReviewedMatchIds: async () => mocks.reviewedIds }))
vi.mock("@/lib/queries/group-members", () => ({ fetchGroupMemberNames: (...args: unknown[]) => mocks.groupQuery(...args) }))
vi.mock("@/lib/queries/player-participation", () => ({ fetchPlayerParticipationRecords: (...args: unknown[]) => mocks.participationQuery(...args) }))
vi.mock("@/lib/queries/player-rounds", () => ({ fetchPlayerRounds: (...args: unknown[]) => mocks.roundsQuery(...args) }))
vi.mock("@/lib/activity-reviews/queries", () => ({ fetchMyActivityReviewRounds: async () => mocks.reviewRounds }))
vi.mock("@/lib/queries/matching-publications", () => ({
  fetchMyMatchingPublications: async () => mocks.publications,
  fetchMyMatchCaptainVersions: async () => mocks.captainVersions,
}))
vi.mock("@/lib/matching/use-survey-window", () => ({ useSurveyWindow: () => "open" }))
import PlayerMatchesPage from "./page"

const registration: PlayerParticipationRecord = {
  id: "submission", created_at: "2026-09-29T00:00:00Z", updated_at: null,
  round: { id: "autumn", round_name: "秋季迎新派对", purpose: "registration", status: "open", survey_start: "2020-01-01T00:00:00Z", survey_end: "2050-09-30T00:00:00Z", activity_start: "2050-10-01", activity_end: "2050-10-02" },
}
const pair = {
  id: "pair-result", session: { session_name: "双人本安排" },
  member_a: { id: "self" }, member_b: { id: "partner", member_identity: { nickname: "小竹" } },
  cancellation_status: "pending",
}

async function renderPage() {
  const stream = await renderToReadableStream(await PlayerMatchesPage())
  return new Response(stream).text()
}

describe("participation page composition", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.matches = []
    mocks.history = []
    mocks.participation = [registration]
    mocks.reviewedIds = new Set()
    mocks.reviewRounds = []
    mocks.publications = []
    mocks.captainVersions = new Map()
    mocks.participationQuery.mockImplementation(async () => mocks.participation)
    mocks.roundsQuery.mockReset().mockResolvedValue([])
    mocks.groupQuery.mockResolvedValue([])
  })

  it("shows the captain badge on the viewer's confirmed assignment only", async () => {
    mocks.matches = [
      { ...pair, status: "confirmed", publication_version: 2, cancellation_status: null },
      { ...pair, id: "other-result", status: "confirmed", publication_version: 2, cancellation_status: null },
    ]
    mocks.history = [{ ...pair, id: "past-result", status: "cancelled", publication_version: 1 }]
    mocks.captainVersions = new Map([["pair-result", 2], ["other-result", 1], ["past-result", 1]])
    const html = await renderPage()
    expect(html.match(/captainBadge/g)).toHaveLength(1)
    expect(html.indexOf("captainBadge")).toBeGreaterThan(html.indexOf('href="/app/matches/pair-result"'))
    expect(html.indexOf("captainBadge")).toBeLessThan(html.indexOf('href="/app/matches/other-result"'))
  })

  it("shows a member's registration even when there have never been any match results", async () => {
    const html = await renderPage()
    expect(html).toContain("matchingEmpty")
    expect(html).toContain('id="participation"')
    expect(html).not.toContain('id="open-matching-title"')
    expect(html).toContain("秋季迎新派对")
    expect(html).toContain('href="/app/matches/rounds/autumn"')
    expect(html).not.toContain('href="/app/matching/survey?round=autumn&amp;from=participation"')
    expect(mocks.participationQuery).toHaveBeenCalledWith("self")
    expect(html.indexOf('id="matching"')).toBeLessThan(html.indexOf('id="participation"'))
  })

  it("puts unsubmitted matching rounds above results in the open-round query's deadline order", async () => {
    const early = { ...registration.round, id: "early", round_name: "先截止的一期", purpose: "matching", survey_end: "2050-09-29T00:00:00Z" }
    const late = { ...early, id: "late", round_name: "后截止的一期", survey_end: "2050-10-01T00:00:00Z" }
    const submitted = { ...early, id: "submitted-matching", round_name: "已填问卷" }
    mocks.roundsQuery.mockResolvedValue([submitted, early, registration.round, { ...early, id: "notice", purpose: "announcement" }, late])
    mocks.participation = [registration, { ...registration, id: "saved-matching", round: submitted }]
    mocks.matches = [pair]

    const html = await renderPage()
    const openSectionStart = html.indexOf('aria-labelledby="open-matching-title"')
    const resultsStart = html.indexOf('id="matching"')
    const openSection = html.slice(openSectionStart, resultsStart)

    expect(openSectionStart).toBeGreaterThan(-1)
    expect(openSectionStart).toBeLessThan(resultsStart)
    expect(openSection).toContain('href="/app/matching/survey?round=early"')
    expect(openSection).toContain('href="/app/matching/survey?round=late"')
    expect(openSection.indexOf("先截止的一期")).toBeLessThan(openSection.indexOf("后截止的一期"))
    expect(openSection).not.toMatch(/submitted-matching|autumn|round=notice/)
    expect(html).toContain('href="/app/matches/rounds/submitted-matching"')
    expect(html).toContain('href="/app/matches/pair-result"')
  })

  it("starts with participation history closed even when there are no current records", async () => {
    mocks.participation = [{
      ...registration,
      round: { ...registration.round, status: "closed", survey_end: "2020-02-01T00:00:00Z", activity_start: "2020-02-05", activity_end: "2020-02-05" },
    }]

    const html = await renderPage()
    const participationSection = html.slice(html.indexOf('id="participation"'))
    expect(participationSection).toContain("noCurrent")
    expect(participationSection).toContain("<details")
    expect(participationSection).not.toMatch(/<details[^>]*\sopen(?:=|\s|>)/)
    expect(participationSection).toContain("秋季迎新派对")
  })

  it("keeps match results and participation visible if the open-round list cannot load", async () => {
    mocks.roundsQuery.mockRejectedValue(new Error("open-round lookup failure"))
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const html = await renderPage()
      expect(html).not.toContain('id="open-matching-title"')
      expect(html).toContain('id="matching"')
      expect(html).toContain('href="/app/matches/rounds/autumn"')
    } finally {
      log.mockRestore()
    }
  })

  it.each(["closed", "paused"] as const)("retains a %s unified review history entry for a manually added participant without a questionnaire signup", async (status) => {
    mocks.participation = []
    mocks.reviewRounds = [{
      roundId: "manual-matching", title: "管理员补录的匹配活动", reviewSystem: "unified", status,
      opensAt: "2026-11-01T00:00:00Z", closesAt: "2026-11-20T00:00:00Z",
      reviewedCount: 1, hasSubmittedFeedback: true, participantCount: 3, canReview: false, canReport: true,
    }]
    const html = await renderPage()
    expect(html).toContain("管理员补录的匹配活动")
    expect(html).toContain("你已评价 1 位玩家")
    expect(html).toContain("查看本场评价")
    expect(html).toContain('href="/app/matches/rounds/manual-matching/reviews"')
    expect(html).not.toContain('href="/app/matching/survey?round=manual-matching')
  })

  it("preserves existing pair and group detail links, review and cancellation state above registrations", async () => {
    mocks.matches = [pair, { id: "group-result", group_members: ["self", "friend"], session: { session_name: "多人本安排" } }]
    mocks.reviewedIds.add("pair-result")
    mocks.groupQuery.mockResolvedValue([{ id: "friend", name: "小叶" }])
    const html = await renderPage()
    expect(html).toContain('href="/app/matches/pair-result"')
    expect(html).toContain('href="/app/matches/group-result"')
    expect(html).toContain("小竹")
    expect(html).toContain("小叶")
    expect(html).toContain("cancelBadgePending")
    expect(html).toContain("reviewed")
    expect(html).toContain("秋季迎新派对")
    expect(html).not.toContain("matchingEmpty")
    expect(mocks.groupQuery).toHaveBeenCalledWith(["friend"])
  })

  it("keeps cancelled history in an expandable section and renders the registration empty state independently", async () => {
    mocks.history = [{ ...pair, id: "cancelled-result", session: { session_name: "上次匹配" }, cancellation_status: "approved" }]
    mocks.participation = []
    const html = await renderPage()
    expect(html).toContain("<details")
    expect(html).toContain("historyTitle")
    expect(html).toContain("上次匹配")
    expect(html).toContain("cancelBadgeApproved")
    expect(html).toContain("matchEnded")
    expect(html).toContain('id="participation"')
    expect(html).toContain('href="/app/matching"')
    expect(html).not.toContain("/app/matches/cancelled-result")
  })

  it("adds an event-review entry for an eligible registration without needing a match result", async () => {
    mocks.reviewRounds = [{ roundId: "autumn", title: "秋季迎新派对", status: "open", opensAt: null, closesAt: null, reviewedCount: 2, participantCount: 12, canReview: true, canReport: true }]
    const html = await renderPage()
    expect(html).toContain('href="/app/matches/rounds/autumn/reviews"')
    expect(html).toContain("继续评价")
    expect(html).toContain("matchingEmpty")
  })

  it("keeps an entry for an administrator-confirmed attendee who has no signup record", async () => {
    mocks.participation = []
    mocks.reviewRounds = [{ roundId: "autumn", title: "秋季迎新派对", status: "open", opensAt: null, closesAt: null, reviewedCount: 0, participantCount: 12, canReview: true, canReport: true }]
    const html = await renderPage()
    expect(html).toContain("秋季迎新派对")
    expect(html).toContain('href="/app/matches/rounds/autumn/reviews"')
    expect(html).not.toContain('href="/app/matches/rounds/autumn"')
  })

  it("distinguishes published unmatched, withdrawn and later submissions without exposing a draft result link", async () => {
    mocks.publications = ["unmatched", "waiting", "withdrawn"].map((status, index) => ({
      round_id: `round-${index}`, round_name: `轮次${index}`, session_id: status === "waiting" ? null : `batch-${index}`,
      session_name: status === "waiting" ? null : `批次${index}`, publication_version: status === "waiting" ? 0 : 1,
      published_at: null, status: status as "unmatched" | "waiting" | "withdrawn", result_id: null,
    }))
    const html = await renderPage()
    expect(html).toContain("publicationUnmatched")
    expect(html).toContain("publicationWaiting")
    expect(html).toContain("publicationWithdrawn")
    expect(html).toContain("轮次0")
    expect(html).not.toContain("批次0")
    expect(html).not.toContain("批次2")
    expect(html).not.toContain("matchingEmpty")
    expect(html).not.toContain('href="/app/matches/batch-')
  })

  it("shows the saved recommended time rather than the result creation date", async () => {
    mocks.matches = [{ ...pair, best_slot: "2026-11-03_晚上", created_at: "2026-10-23T00:00:00Z", session: { session_name: "第一批", round: { round_name: "秋季轮次" } } }]
    const html = await renderPage()
    expect(html).toContain("秋季轮次")
    expect(html).not.toContain("第一批")
    expect(html).toContain("recommendedTime")
    expect(html).toContain("2026/11/3")
    expect(html).toContain("晚上")
    expect(html).not.toContain("2026/10/23")
  })
})
