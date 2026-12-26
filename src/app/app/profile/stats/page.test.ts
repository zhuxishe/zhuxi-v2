import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import zh from "@/messages/zh.json"
import ja from "@/messages/ja.json"
import PlayerStatsPage from "./page"

const mocks = vi.hoisted(() => ({
  locale: "zh" as "zh" | "ja",
  summary: vi.fn(), peer: vi.fn(), legacy: vi.fn(),
}))
vi.mock("@/lib/auth/player", () => ({ requirePlayer: async () => ({ memberId: "member" }) }))
vi.mock("@/lib/profile/queries", () => ({ fetchMyProfileSummary: mocks.summary, fetchMyPeerActivities: mocks.peer }))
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
  it.each(["zh", "ja"] as const)("uses the full rated count and only the newest peer activities in %s", async (locale) => {
    mocks.locale = locale
    mocks.peer.mockResolvedValue([{ id: "event", title: "周末活动", activity_date: "2026-12-12" }])
    const html = renderToStaticMarkup(await PlayerStatsPage())
    expect(html).toContain(">67<")
    expect(html).not.toContain(">993<")
    expect(html).toContain((locale === "zh" ? zh : ja).playerStats.countRule)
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
    expect(html).not.toContain(zh.playerStats.countRule)
    expect(mocks.legacy).toHaveBeenCalledWith("member")
    expect(mocks.peer).not.toHaveBeenCalled()
  })
})
