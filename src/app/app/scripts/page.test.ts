import { afterEach, describe, expect, it, vi } from "vitest"
import { renderWithIntl } from "@/__tests__/render-with-intl"
import { mapLargeActivityRow } from "@/lib/player-activity/selection"
import PlayerActivityPage from "./page"

const mocks = vi.hoisted(() => ({ hub: vi.fn(), locale: vi.fn() }))
vi.mock("@/lib/auth/player", () => ({ requirePlayer: async () => ({ memberId: "player" }) }))
vi.mock("@/lib/player-activity/queries", () => ({ fetchPlayerActivityHub: mocks.hub }))
vi.mock("next-intl/server", () => ({
  getLocale: mocks.locale,
  getTranslations: async () => (key: string) => key,
}))

function activity(id: string, extra: Record<string, unknown> = {}) {
  return mapLargeActivityRow({
    id, title: id, event_date: "2026-12-26", status: "published",
    registration_status: "open", registration_url: "https://example.com/signup", ...extra,
  }, "zh")!
}

async function render(locale: "zh" | "ja" = "zh") {
  mocks.locale.mockResolvedValue(locale)
  return renderWithIntl(await PlayerActivityPage(), locale)
}

describe("activity hub badges", () => {
  afterEach(() => vi.useRealTimers())

  it("keeps two identical badges, then changes just the card whose deadline passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const deadline = "2026-12-19T18:00:00+09:00"
    vi.setSystemTime(new Date("2026-12-19T17:59:59+09:00"))
    mocks.hub.mockResolvedValue({
      settings: { largeActivitiesEnabled: true },
      largeActivities: [activity("winter", { registration_deadline: deadline }), activity("new-year")],
    })
    expect((await render()).match(/报名中/g)).toHaveLength(2)
    expect(mocks.hub).toHaveBeenCalledWith("zh", expect.any(Date), { includeRegistrationRound: true })
    vi.setSystemTime(new Date(deadline))
    expect(await render()).toMatch(/large\/winter.*报名截止.*large\/new-year.*报名中/)
    expect(await render("ja")).toMatch(/large\/winter.*受付終了.*large\/new-year.*受付中/)
  })

  it("distinguishes a recap from an ordinary past event even if both signup URLs remain", async () => {
    const day = "2020-01-01"
    mocks.hub.mockResolvedValue({
      settings: { largeActivitiesEnabled: true },
      largeActivities: [
        activity("first", { event_date: day, gallery_urls: ["https://example.com/photo.jpg"] }),
        activity("second", { event_date: day }),
      ],
    })
    const html = await render()
    expect(html).toMatch(/large\/first.*活动回顾.*large\/second.*往期活动/)
    expect(html).not.toMatch(/报名中|最新活动/)
  })
})
