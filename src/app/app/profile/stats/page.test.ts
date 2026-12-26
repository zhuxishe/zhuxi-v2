import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import zh from "@/messages/zh.json"
import ja from "@/messages/ja.json"
import PlayerStatsPage from "./page"

const mocks = vi.hoisted(() => ({
  locale: "zh" as "zh" | "ja",
  summary: vi.fn(), peer: vi.fn(), participated: vi.fn(), legacy: vi.fn(),
}))
vi.mock("@/lib/auth/player", () => ({ requirePlayer: async () => ({ memberId: "member" }) }))
vi.mock("@/lib/profile/queries", () => ({ fetchMyProfileSummary: mocks.summary, fetchMyPeerActivities: mocks.peer, fetchMyParticipatedActivities: mocks.participated }))
vi.mock("@/lib/queries/activities", () => ({
  fetchMemberStats: async () => ({ activity_count: 993, review_count: 1, avg_review_score: 4 }),
  fetchPlayerActivities: mocks.legacy,
}))
vi.mock("next-intl/server", () => ({
  getTranslations: async () => {
    const copy = mocks.locale === "zh" ? zh.playerStats : ja.playerStats
    const translate = (key: keyof typeof copy) => copy[key]
    return Object.assign(translate, { raw: translate })
  },
}))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.locale = "zh"
  mocks.summary.mockResolvedValue({ level: 1, compatibilityState: "published", activityCount: 67 })
})

describe("player statistics", () => {
  it.each(["zh", "ja"] as const)("displays participation totals and the matching list independent of ratings in %s", async locale => {
    mocks.locale = locale
    mocks.summary.mockResolvedValue({ level: 1, compatibilityState: "locked", activityCount: 67, activityCountBasis: "participated" })
    mocks.participated.mockResolvedValue([{ id: "event", title: "没有收到评分的活动", activity_date: "2026-12-20" }])
    const html = renderToStaticMarkup(await PlayerStatsPage())
    expect(html).toContain(">67<")
    expect(html).toContain("没有收到评分的活动")
    expect(html).toMatch(/<h2 id="activity-stats-title"[^>]*>[^<]+<\/h2><div class="grid grid-cols-3/)
    expect(mocks.participated).toHaveBeenCalledWith()
    expect(mocks.peer).not.toHaveBeenCalled()
    expect(mocks.legacy).not.toHaveBeenCalled()
  })

  it("does not switch to a rated or legacy list when the participated list is empty or unavailable", async () => {
    mocks.summary.mockResolvedValue({ level: 1, compatibilityState: "accumulating", activityCount: 0, activityCountBasis: "participated" })
    mocks.participated.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("denied"))
    expect(renderToStaticMarkup(await PlayerStatsPage())).toContain(zh.playerStats.noParticipatedActivities)
    expect(renderToStaticMarkup(await PlayerStatsPage())).toContain(zh.playerStats.activitiesUnavailable)
    expect(mocks.peer).not.toHaveBeenCalled()
    expect(mocks.legacy).not.toHaveBeenCalled()
  })

  it.each(["zh", "ja"] as const)("uses the full rated count and only the newest peer activities in %s", async (locale) => {
    mocks.locale = locale
    mocks.peer.mockResolvedValue([{ id: "event", title: "周末活动", activity_date: "2026-12-12" }])
    const html = renderToStaticMarkup(await PlayerStatsPage())
    expect(html).toContain(">67<")
    expect(html).not.toContain(">993<")
    expect(html).toContain("周末活动")
    expect(mocks.peer).toHaveBeenCalledWith()
    expect(mocks.legacy).not.toHaveBeenCalled()
  })

  it("keeps an empty result distinct from a failed read without falling back to unrelated records", async () => {
    mocks.summary.mockResolvedValue({ level: 1, compatibilityState: "locked", activityCount: 0 })
    mocks.peer.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("forbidden"))
    expect(renderToStaticMarkup(await PlayerStatsPage())).toContain(zh.playerStats.noRatedActivities)
    expect(renderToStaticMarkup(await PlayerStatsPage())).toContain(zh.playerStats.activitiesUnavailable)
    expect(mocks.legacy).not.toHaveBeenCalled()
  })

  it("uses original activity records and locations before the profile migration", async () => {
    mocks.summary.mockResolvedValue({ level: 1, activityCount: 1 })
    mocks.legacy.mockResolvedValue([{ id: "old", title: "旧记录", activity_date: "2026-10-01", location: "池袋" }])
    const html = renderToStaticMarkup(await PlayerStatsPage())
    expect(html).toContain("池袋")
    expect(mocks.legacy).toHaveBeenCalledWith("member")
    expect(mocks.peer).not.toHaveBeenCalled()
  })
})
