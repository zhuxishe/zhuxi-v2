import { describe, expect, it } from "vitest"
import {
  buildLargeActivitySections,
  buildSocialScriptSections,
  filterPlayerScripts,
  getLargeActivityBadge,
  isUpcomingLargeActivity,
  mapLargeActivityRow,
  mapPlayerScriptRow,
  selectLargeActivitiesForHome,
  selectLatestCompletedLargeActivityId,
  sortSocialScriptsForHome,
} from "./selection"
import type { LargeActivitySummary, PlayerScriptSummary } from "./types"

const NOW = new Date("2026-07-17T12:00:00+09:00")

function activity(overrides: Partial<LargeActivitySummary> = {}): LargeActivitySummary {
  return {
    id: "activity-default",
    sourceKey: null,
    title: "活动",
    summary: "",
    content: null,
    coverUrl: null,
    galleryUrls: [],
    startAt: "2026-07-20T10:00:00+09:00",
    endAt: null,
    eventDate: "2026-07-20",
    location: null,
    organizerName: null,
    feeNote: null,
    capacityNote: null,
    registrationUrl: null,
    registrationRoundId: null,
    registrationStatus: "coming_soon",
    registrationDeadline: null,
    registrationLabel: null,
    status: "published",
    tags: [],
    showOnPlayerHome: false,
    playerHomeOrder: 9999,
    pinInPlayerLibrary: false,
    playerLibraryOrder: 9999,
    createdAt: "2026-07-01T00:00:00Z",
    ...overrides,
  }
}

function script(overrides: Partial<PlayerScriptSummary> = {}): PlayerScriptSummary {
  return {
    id: "script-default",
    title: "猫鼠游戏",
    author: null,
    coverUrl: null,
    genreTags: ["欢乐"],
    playerCountMin: 4,
    playerCountMax: 6,
    durationMinutes: 120,
    budget: null,
    location: "新宿",
    createdAt: "2026-07-01T00:00:00Z",
    isFeatured: false,
    isSocialScript: true,
    showOnPlayerActivity: false,
    playerActivityOrder: 9999,
    pinInSocialLibrary: false,
    socialLibraryOrder: 9999,
    ...overrides,
  }
}

describe("Player activity adapters", () => {
  it("falls back to legacy event fields before the activity migration", () => {
    const mapped = mapLargeActivityRow({
      id: "legacy",
      title: "旧活动",
      summary: "简介",
      event_date: "2026-07-21",
      is_published: true,
      sort_order: 4,
    }, "ja")

    expect(mapped).toMatchObject({
      id: "legacy",
      title: "旧活动",
      status: "published",
      organizerName: null,
      registrationRoundId: null,
      startAt: "2026-07-21T00:00:00+09:00",
      playerLibraryOrder: 4,
      showOnPlayerHome: false,
    })
  })

  it("uses Japanese content and old featured flags as social fallbacks", () => {
    const mapped = mapPlayerScriptRow({
      id: "social",
      title: "中文",
      title_ja: "日本語",
      genre_tags: [],
      is_featured: true,
    }, "ja")

    expect(mapped).toMatchObject({
      title: "日本語",
      isSocialScript: true,
      showOnPlayerActivity: true,
      pinInSocialLibrary: true,
    })
  })

  it("does not treat every legacy published script as a social script", () => {
    const mapped = mapPlayerScriptRow({
      id: "legacy-standard",
      title: "普通剧本",
      genre_tags: [],
      is_featured: false,
    }, "zh")

    expect(mapped).toMatchObject({
      isSocialScript: false,
      showOnPlayerActivity: false,
      pinInSocialLibrary: false,
    })
  })
})

describe("Player activity selection", () => {
  it("keeps explicit parent recommendations in configured order and hides cancelled items", () => {
    const result = selectLargeActivitiesForHome([
      activity({ id: "auto-upcoming", startAt: "2026-07-18T10:00:00+09:00" }),
      activity({ id: "manual-second", showOnPlayerHome: true, playerHomeOrder: 2 }),
      activity({ id: "manual-first", showOnPlayerHome: true, playerHomeOrder: 1 }),
      activity({ id: "cancelled", status: "cancelled", showOnPlayerHome: true, playerHomeOrder: 0 }),
    ], NOW)

    expect(result.map((item) => item.id)).toEqual(["manual-first", "manual-second"])
  })

  it("does not auto-fill unselected large-activity slots", () => {
    const result = selectLargeActivitiesForHome([
      activity({ id: "manual", showOnPlayerHome: true, playerHomeOrder: 1 }),
      activity({ id: "future-near", startAt: "2026-07-18T10:00:00+09:00" }),
      activity({ id: "future-far", startAt: "2026-08-20T10:00:00+09:00" }),
    ], NOW)

    expect(result.map((item) => item.id)).toEqual(["manual"])
  })

  it("treats an activity as current until endAt has passed", () => {
    expect(isUpcomingLargeActivity(activity({
      startAt: "2026-07-16T10:00:00+09:00",
      endAt: "2026-07-17T18:00:00+09:00",
    }), NOW)).toBe(true)
    expect(isUpcomingLargeActivity(activity({
      startAt: "2026-07-16T10:00:00+09:00",
      endAt: "2026-07-17T11:59:00+09:00",
    }), NOW)).toBe(false)
  })

  it("keeps a date-only activity upcoming for the full Tokyo calendar day", () => {
    const dateOnly = activity({
      startAt: "2026-07-20T00:00:00+09:00",
      eventDate: "2026-07-20",
    })

    expect(isUpcomingLargeActivity(dateOnly, new Date("2026-07-20T23:30:00+09:00"))).toBe(true)
    expect(isUpcomingLargeActivity(dateOnly, new Date("2026-07-21T00:01:00+09:00"))).toBe(false)
  })

  it("badges only the most recent completed published activity, regardless of pinning", () => {
    const older = activity({ id: "pinned", startAt: "2026-07-14T17:00:00+09:00", pinInPlayerLibrary: true })
    const latest = activity({ id: "latest", startAt: null, eventDate: "2026-07-15" })
    const ongoing = activity({ id: "ongoing", startAt: "2026-07-16T10:00:00+09:00", endAt: "2026-07-17T18:00:00+09:00" })
    const cancelled = activity({ id: "cancelled", startAt: "2026-07-16T18:00:00+09:00", status: "cancelled" })
    const draft = activity({ id: "draft", startAt: "2026-07-16T18:00:00+09:00", status: "draft" })
    const undated = activity({ id: "undated", startAt: null, eventDate: null })
    const activities = [older, latest, ongoing, cancelled, draft, undated]

    const latestId = selectLatestCompletedLargeActivityId(activities, NOW)

    expect(latestId).toBe("latest")
    expect(activities.map((item) => getLargeActivityBadge(item, latestId, NOW))).toEqual([
      null, "latest", "upcoming", "cancelled", null, null,
    ])
    expect(selectLatestCompletedLargeActivityId([ongoing, cancelled, draft, undated], NOW)).toBeNull()
  })

  it("selects one stable winner when eligible activity dates tie", () => {
    const first = activity({ id: "a", startAt: "2026-07-16T12:00:00+09:00" })
    const second = activity({ id: "b", startAt: "2026-07-16T12:00:00+09:00" })

    expect(selectLatestCompletedLargeActivityId([second, first], NOW)).toBe("a")
    expect(selectLatestCompletedLargeActivityId([first, second], NOW)).toBe("a")
  })

  it("places upcoming before latest and retains cancelled entries in the child library", () => {
    const sections = buildLargeActivitySections([
      activity({ id: "past", startAt: "2026-07-10T10:00:00+09:00" }),
      activity({ id: "future", startAt: "2026-07-20T10:00:00+09:00" }),
      activity({ id: "cancelled", status: "cancelled", startAt: "2026-07-19T10:00:00+09:00" }),
      activity({ id: "draft", status: "draft" }),
    ], NOW)

    expect(sections.upcoming.map((item) => item.id)).toEqual(["cancelled", "future"])
    expect(sections.latest.map((item) => item.id)).toEqual(["past"])
  })
})

describe("Social script presentation", () => {
  it("respects the parent limit and configured ordering", () => {
    const result = sortSocialScriptsForHome([
      script({ id: "second", showOnPlayerActivity: true, playerActivityOrder: 2 }),
      script({ id: "first", showOnPlayerActivity: true, playerActivityOrder: 1 }),
      script({ id: "hidden", showOnPlayerActivity: false }),
    ], 1)
    expect(result.map((item) => item.id)).toEqual(["first"])
  })

  it("does not auto-fill unselected social-script slots", () => {
    const result = sortSocialScriptsForHome([
      script({ id: "manual", showOnPlayerActivity: true, playerActivityOrder: 1 }),
      script({ id: "pinned-fill", pinInSocialLibrary: true, socialLibraryOrder: 2 }),
      script({ id: "regular-fill", createdAt: "2026-07-10T00:00:00Z" }),
      script({ id: "not-social", isSocialScript: false, createdAt: "2026-07-11T00:00:00Z" }),
    ], 3)

    expect(result.map((item) => item.id)).toEqual(["manual"])
  })

  it("allows a zero recommendation limit without leaking an item", () => {
    expect(sortSocialScriptsForHome([
      script({ id: "manual", showOnPlayerActivity: true }),
    ], 0)).toEqual([])
  })

  it("does not duplicate pinned scripts in the more section", () => {
    const sections = buildSocialScriptSections([
      script({ id: "pinned", pinInSocialLibrary: true, socialLibraryOrder: 1 }),
      script({ id: "more" }),
    ])
    expect(sections.pinned.map((item) => item.id)).toEqual(["pinned"])
    expect(sections.more.map((item) => item.id)).toEqual(["more"])
  })

  it("filters the full library by search and genre", () => {
    const scripts = [
      script({ id: "cat", title: "猫鼠游戏", genreTags: ["欢乐"] }),
      script({ id: "wolf", title: "月夜狼袭", genreTags: ["推理"] }),
    ]
    expect(filterPlayerScripts(scripts, "狼", "推理").map((item) => item.id)).toEqual(["wolf"])
  })
})
