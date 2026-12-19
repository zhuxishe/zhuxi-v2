import { beforeEach, describe, expect, it, vi } from "vitest"
import { resolveLargeActivityRegistration } from "./registration"
import { resolveLargeActivityHomeBadge } from "./registration-badge"
import { mapLargeActivityRow } from "./selection"
import type { LargeActivitySummary } from "./types"

const mocks = vi.hoisted(() => ({
  fetchPlayerRound: vi.fn(),
  fetchSubmittedRoundIds: vi.fn(),
  getRoundSubmissionAccess: vi.fn(),
}))
vi.mock("@/lib/queries/player-rounds", () => ({
  fetchPlayerRound: mocks.fetchPlayerRound,
  fetchSubmittedRoundIds: mocks.fetchSubmittedRoundIds,
}))
vi.mock("@/lib/matching/round-submission-access", () => ({
  getRoundSubmissionAccess: mocks.getRoundSubmissionAccess,
}))

const round = {
  id: "86279b51-f0c8-497e-a13e-f15f5ccb76df",
  purpose: "registration",
  status: "open",
  survey_start: "2026-11-25T09:00:00+09:00",
  survey_end: "2026-11-25T18:00:00+09:00",
  deleted_at: null,
  is_test: false,
}
const activity = {
  status: "published",
  registrationStatus: "open",
  registrationUrl: "https://example.com/previous-form",
  registrationDeadline: "2026-11-23T18:00:00+09:00",
  registrationRoundId: round.id,
} as const
const now = new Date("2026-11-25T12:00:00+09:00")

beforeEach(() => {
  vi.resetAllMocks()
  mocks.fetchPlayerRound.mockResolvedValue(round)
  mocks.fetchSubmittedRoundIds.mockResolvedValue([])
  mocks.getRoundSubmissionAccess.mockResolvedValue({ allowed: true })
})

describe("large activity signup", () => {
  it("uses the authenticated player's linked round instead of the older manual URL and deadline", async () => {
    expect(await resolveLargeActivityRegistration(activity, "current-player", now)).toEqual({
      source: "round",
      status: "open",
      href: `/app/matching/survey?round=${round.id}`,
      deadline: round.survey_end,
    })
    expect(mocks.fetchPlayerRound).toHaveBeenCalledWith(round.id)
    expect(mocks.getRoundSubmissionAccess).toHaveBeenCalledWith(round, "current-player")
  })

  it("shares the round's last seat and then blocks its public signup link", async () => {
    const capacity = { limit: 30, count: 29, isRegistered: false }
    mocks.fetchPlayerRound.mockResolvedValue({ ...round, capacity })
    expect(await resolveLargeActivityRegistration(activity, "self", now)).toMatchObject({ status: "open", capacity })
    mocks.fetchPlayerRound.mockResolvedValue({ ...round, capacity: { ...capacity, count: 30 } })
    expect(await resolveLargeActivityRegistration(activity, "self", now)).toMatchObject({ status: "full", href: null })
  })

  it.each([["registration", "registered"], ["matching", "submitted"]])("takes an existing %s participant to their record even when full", async (purpose, status) => {
    mocks.fetchPlayerRound.mockResolvedValue({ ...round, purpose, capacity: { limit: 1, count: 1, isRegistered: true } })
    expect(await resolveLargeActivityRegistration(activity, "self", now)).toMatchObject({ status, href: `/app/matches/rounds/${round.id}` })
  })

  it.each([
    ["2026-11-25T08:59:59+09:00", "coming_soon"],
    ["2026-11-25T18:00:00+09:00", "ended"],
  ])("reads the actual signup window at %s", async (clock, status) => {
    expect(await resolveLargeActivityRegistration(activity, "current-player", new Date(clock))).toEqual({
      source: "round", status, href: null, deadline: round.survey_end,
    })
  })

  it("closes the entry immediately when an administrator closes the round", async () => {
    mocks.fetchPlayerRound.mockResolvedValue({ ...round, status: "closed" })
    expect(await resolveLargeActivityRegistration(activity, "current-player", now)).toEqual({
      source: "round", status: "closed", href: null, deadline: round.survey_end,
    })
  })

  it.each([
    null,
    { ...round, is_test: true },
    { ...round, purpose: "announcement" },
    { ...round, status: "draft" },
    { ...round, deleted_at: "2026-11-24T15:00:00Z" },
  ])("hides the linked date and signup for unavailable rounds", async (unavailable) => {
    mocks.fetchPlayerRound.mockResolvedValue(unavailable)
    expect(await resolveLargeActivityRegistration(activity, "current-player", now)).toEqual({
      source: "round", status: "closed", href: null, deadline: null,
    })
    expect(mocks.getRoundSubmissionAccess).not.toHaveBeenCalled()
  })

  it("hides the round when the player fails its participation check", async () => {
    mocks.getRoundSubmissionAccess.mockResolvedValue({ allowed: false, error: "roundParticipationNotAllowed" })
    expect(await resolveLargeActivityRegistration(activity, "current-player", now)).toEqual({
      source: "round", status: "closed", href: null, deadline: null,
    })
  })

  it("keeps manual signup behavior for an unlinked activity", async () => {
    const manual = { ...activity, registrationRoundId: null }
    const dates = { opens: new Date("2026-11-23T12:00:00+09:00"), expired: now }
    expect(await resolveLargeActivityRegistration(manual, "current-player", dates.opens)).toEqual({
      source: "manual", status: "open", href: activity.registrationUrl, deadline: activity.registrationDeadline,
    })
    expect(await resolveLargeActivityRegistration(manual, "current-player", dates.expired)).toMatchObject({
      source: "manual", status: "closed",
    })
    expect(mocks.fetchPlayerRound).not.toHaveBeenCalled()
  })
})

describe("large activity home badges", () => {
  const card = mapLargeActivityRow({
    id: "event", title: "交流会", status: "published", event_date: "2026-11-28",
    cover_url: "/cover.webp", summary: "活动简介",
  }, "zh")!
  const badge = (patch: Partial<LargeActivitySummary> = {}, clock = now) =>
    resolveLargeActivityHomeBadge({ ...card, ...patch }, "self", clock)

  it("allows identical labels and applies linked signup windows independently of the manual fields", async () => {
    expect(await Promise.all([badge(activity), badge({ ...activity, id: "another", registrationRoundId: null,
      registrationDeadline: null })])).toEqual(["open", "open"])
    expect(await badge(activity, new Date("2026-11-25T08:59:59+09:00"))).toBe("coming_soon")
    expect(await badge(activity, new Date(round.survey_end))).toBe("closed")
    mocks.fetchPlayerRound.mockResolvedValue({ ...round, status: "closed" })
    expect(await badge(activity)).toBe("closed")
  })

  it("uses a personal badge before full or closed, including rounds without a cap", async () => {
    const capacity = { limit: 1, count: 1, isRegistered: false }
    mocks.fetchPlayerRound.mockResolvedValueOnce({ ...round, capacity })
    expect(await badge(activity)).toBe("full")
    mocks.fetchPlayerRound.mockResolvedValueOnce({ ...round, capacity: { ...capacity, isRegistered: true } })
    expect(await badge(activity)).toBe("registered")
    expect(mocks.fetchSubmittedRoundIds).not.toHaveBeenCalled()

    mocks.fetchSubmittedRoundIds.mockResolvedValue([round.id])
    expect(await badge(activity)).toBe("registered")
    expect(mocks.fetchSubmittedRoundIds).toHaveBeenCalledWith("self", [round.id])
    mocks.fetchPlayerRound.mockResolvedValue({ ...round, purpose: "matching", status: "matched" })
    expect(await badge(activity)).toBe("submitted")
    expect(await resolveLargeActivityRegistration(activity, "self", now)).toMatchObject({ status: "ended", href: null })
  })

  it("does not claim a disabled or inaccessible round is closed or fall back to a previous URL", async () => {
    mocks.getRoundSubmissionAccess.mockResolvedValueOnce({ allowed: false })
    expect(await badge(activity)).toBe("upcoming")
    mocks.fetchPlayerRound.mockResolvedValueOnce(null)
    expect(await badge(activity)).toBe("upcoming")
    expect(mocks.fetchSubmittedRoundIds).not.toHaveBeenCalled()
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      mocks.fetchPlayerRound.mockRejectedValueOnce(new Error("unavailable"))
      expect(await badge(activity)).toBe("upcoming")
    } finally {
      log.mockRestore()
    }
  })

  it("requires a usable link to advertise manual signup and handles the exact deadline", async () => {
    expect(await badge()).toBe("upcoming")
    expect(await badge({ registrationUrl: activity.registrationUrl })).toBe("coming_soon")
    expect(await badge({ registrationStatus: "open", registrationUrl: "javascript:void(0)" })).toBe("upcoming")
    expect(await badge({ ...activity, registrationRoundId: null, registrationDeadline: now.toISOString() })).toBe("closed")
    expect(await badge({ registrationStatus: "ended" })).toBe("closed")
    expect(await badge({ startAt: null, eventDate: null })).toBeNull()
  })

  it("respects Tokyo date-only boundaries and never guesses the start from a synthetic midnight", async () => {
    const evening = new Date("2026-11-28T23:59:59+09:00")
    expect(await badge({}, evening)).toBe("today")
    expect(await badge({ endAt: "2026-11-29T01:00:00+09:00" }, evening)).toBe("today")
    expect(await badge({}, new Date("2026-11-29T00:00:00+09:00"))).toBe("past")
  })

  it("prioritizes cancellation and actual start/end times over stale signup information", async () => {
    const event = { ...activity, startAt: now.toISOString(), endAt: "2026-11-25T15:00:00+09:00" }
    expect(await badge({ ...event, status: "cancelled" })).toBe("cancelled")
    expect(await badge(event)).toBe("ongoing")
    expect(await badge(event, new Date(event.endAt))).toBe("past")
    expect(mocks.fetchPlayerRound).not.toHaveBeenCalled()
  })

  it("only promises a recap for additional photos or an explicitly marked write-up", async () => {
    const past = { endAt: "2026-11-20T12:00:00+09:00" }
    expect(await badge({ ...past, galleryUrls: ["/cover.webp", " "], content: "普通介绍" })).toBe("past")
    expect(await badge({ ...past, galleryUrls: ["/extra.webp"] })).toBe("recap")
    expect(await badge({ ...past, tags: ["活动回顾"], content: "<br>" })).toBe("past")
    expect(await badge({ ...past, tags: ["活动回顾"], content: "那天，我们在东京见面了。" })).toBe("recap")
  })
})
