import { isValidElement, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ player: vi.fn(), round: vi.fn(), submission: vi.fn(), redirect: vi.fn(), readiness: vi.fn(), access: vi.fn(), reviews: vi.fn(), organizers: vi.fn() }))
vi.mock("@/lib/queries/round-activity-organizers", () => ({ fetchRoundActivityOrganizers: mocks.organizers }))
vi.mock("@/lib/auth/player", () => ({ requirePlayer: mocks.player }))
vi.mock("@/lib/queries/player-rounds", () => ({ fetchPlayerRound: mocks.round }))
vi.mock("@/lib/queries/rounds", () => ({ fetchMySubmission: mocks.submission, fetchOpenRound: mocks.round, fetchLatestRound: mocks.round }))
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }))
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }))
vi.mock("@/components/player/SurveyForm", () => ({ SurveyForm: "survey-form" }))
vi.mock("@/lib/matching/readiness-server", () => ({ fetchMyMatchingReadiness: mocks.readiness }))
vi.mock("@/components/player/MatchingProfileGate", () => ({ MatchingProfileGate: "profile-gate" }))
vi.mock("@/lib/matching/round-submission-access", () => ({ getRoundSubmissionAccess: mocks.access }))
vi.mock("@/lib/registration-review-gate/server", () => ({ fetchRegistrationReviewGate: mocks.reviews }))
vi.mock("@/components/player/RegistrationReviewGate", () => ({ RegistrationReviewGate: "review-gate" }))
import SurveyPage from "./page"
import SurveySuccessPage from "./success/page"

type NodeProps = { text?: string; href?: string; children?: ReactNode; fromParticipation?: boolean; missing?: string[]; failed?: boolean; existing?: { cancelled_at?: string | null; updated_at?: string | null; custom_answers?: unknown } | null }
function nodes(node: ReactNode): NodeProps[] {
  if (Array.isArray(node)) return node.flatMap(nodes)
  if (!isValidElement<NodeProps>(node)) return []
  return [node.props, ...nodes(node.props.children)]
}
const hrefs = (node: ReactNode) => nodes(node).flatMap((props) => props.href ? [props.href] : [])
const roundId = "429eea31-9986-42a8-b2b9-67f792e07173"
const recordHref = `/app/matches/rounds/${roundId}`
const editHref = `/app/matching/survey?round=${roundId}`
const round = { id: roundId, status: "open", purpose: "registration", survey_start: "2026-09-29T00:00:00Z", survey_end: "2026-10-01T00:00:00Z" }

describe("survey participation navigation", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime("2026-09-30T00:00:00Z")
    mocks.access.mockResolvedValue({ allowed: true })
    mocks.player.mockResolvedValue({ memberId: "own-member" })
    mocks.organizers.mockResolvedValue(new Map())
    mocks.readiness.mockResolvedValue({ supplementary: true, personality: true, quiz: true, missing: [] })
    mocks.round.mockResolvedValue(round)
    mocks.submission.mockResolvedValue({ id: "own-submission", availability: {} })
    mocks.reviews.mockResolvedValue({ blockers: [] })
    mocks.redirect.mockImplementation((href: string) => { throw new Error(`redirect:${href}`) })
  })
  afterEach(() => vi.useRealTimers())

  it.each(["roundParticipationNotAllowed", "roundParticipationCheckFailed"])("shows %s before loading answers or asking for profile work", async (error) => {
    mocks.access.mockResolvedValue({ allowed: false, error })
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(nodes(page).some((props) => props.children === error)).toBe(true)
    expect(nodes(page).some((props) => props.existing !== undefined)).toBe(false)
    expect(mocks.submission).not.toHaveBeenCalled()
    expect(mocks.organizers).not.toHaveBeenCalled()
    expect(mocks.readiness).not.toHaveBeenCalled()
    expect(mocks.access).toHaveBeenCalledWith(round, "own-member")
    expect(hrefs(page)).toEqual(["/app"])
  })

  it.each(["registration", "matching"])("includes the current linked organizer on a direct %s signup", async (purpose) => {
    mocks.round.mockResolvedValue({ ...round, purpose })
    mocks.organizers.mockResolvedValue(new Map([[roundId, "小林"]]))
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(mocks.organizers).toHaveBeenCalledWith([roundId])
    expect(nodes(page)).toContainEqual(expect.objectContaining({ organizerName: "小林" }))
  })

  it("opens a full round's details without asking a new player to complete signup requirements", async () => {
    mocks.round.mockResolvedValue({ ...round, purpose: "matching", capacity: { limit: 3, count: 3, isRegistered: false } })
    mocks.submission.mockResolvedValue(null)
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(nodes(page).some((props) => props.existing === null)).toBe(true)
    expect(mocks.access).toHaveBeenCalled()
    expect(mocks.readiness).not.toHaveBeenCalled()
    expect(mocks.reviews).not.toHaveBeenCalled()
  })

  it("keeps closure and announcement views independent of submission eligibility", async () => {
    mocks.access.mockResolvedValue({ allowed: false, error: "roundParticipationNotAllowed" })
    mocks.round.mockResolvedValue({ ...round, status: "closed" })
    const closed = await SurveyPage({ searchParams: Promise.resolve({ round: roundId, from: "participation" }) })
    expect(hrefs(closed)).toEqual([recordHref])
    expect(mocks.access).not.toHaveBeenCalled()
    mocks.round.mockResolvedValue({ ...round, purpose: "announcement" })
    await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(mocks.access).not.toHaveBeenCalled()
  })

  it("does not turn a failed legacy-entry eligibility lookup into no available round", async () => {
    mocks.round.mockRejectedValue(new Error("roundParticipationCheckFailed"))
    const page = await SurveyPage({ searchParams: Promise.resolve({}) })
    expect(nodes(page).some((props) => props.children === "roundParticipationCheckFailed")).toBe(true)
    expect(mocks.submission).not.toHaveBeenCalled()
  })

  it("does not call an open but ineligible legacy fallback round closed", async () => {
    mocks.round.mockResolvedValueOnce(null).mockResolvedValueOnce(round)
    const page = await SurveyPage({ searchParams: Promise.resolve({}) })
    expect(nodes(page).some((props) => props.text === "noRound")).toBe(true)
    expect(nodes(page).some((props) => props.text === "roundClosed")).toBe(false)
    expect(mocks.submission).not.toHaveBeenCalled()
  })

  it("never renders editable matching answers for an incomplete direct-link visitor", async () => {
    mocks.round.mockResolvedValue({ ...round, purpose: "matching" })
    mocks.readiness.mockResolvedValue({ supplementary: false, personality: true, quiz: false, missing: ["supplementary", "quiz"] })
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId, from: "participation" }) })
    expect(nodes(page).some((props) => props.existing !== undefined)).toBe(false)
    expect(nodes(page)[0]).toMatchObject({ missing: ["supplementary", "quiz"], fromParticipation: true, backHref: recordHref })
  })

  it("fails closed when completion cannot be read and does not claim missing answers", async () => {
    mocks.round.mockResolvedValue({ ...round, purpose: "matching" })
    mocks.readiness.mockRejectedValue(new Error("offline"))
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(nodes(page)[0]).toMatchObject({ failed: true, missing: [] })
    expect(nodes(page).some((props) => props.existing !== undefined)).toBe(false)
  })

  it("uses the existing retry boundary instead of showing a blank form when saved answers cannot be read", async () => {
    mocks.submission.mockRejectedValue(new Error("saved answer read failed"))
    await expect(SurveyPage({ searchParams: Promise.resolve({ round: roundId }) }))
      .rejects.toThrow("saved answer read failed")
    expect(mocks.readiness).not.toHaveBeenCalled()
  })

  it("allows a complete member and leaves fixed-time registration outside this gate", async () => {
    await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(mocks.readiness).not.toHaveBeenCalled()
    mocks.round.mockResolvedValue({ ...round, purpose: "matching" })
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(nodes(page).some((props) => props.existing !== undefined)).toBe(true)
  })

  it("returns a record edit to its owned record and preserves the fixed source for submission", async () => {
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId, from: "participation" }) })
    expect(hrefs(page)).toEqual([recordHref])
    expect(nodes(page).find((props) => props.fromParticipation !== undefined)?.fromParticipation).toBe(true)
    expect(mocks.submission).toHaveBeenCalledWith(roundId, "own-member")
  })

  it("passes saved answers and cancellation version to the form without losing the record return link", async () => {
    const cancelledAt = "2026-09-29T08:00:00Z"
    const updatedAt = "2026-09-29T08:00:01Z"
    mocks.submission.mockResolvedValue({ id: "own-submission", availability: {}, cancelled_at: cancelledAt, updated_at: updatedAt, custom_answers: { food: "veg" } })
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId, from: "participation" }) })
    expect(hrefs(page)).toEqual([recordHref])
    expect(nodes(page).find((props) => props.fromParticipation !== undefined)).toMatchObject({
      fromParticipation: true, existing: { id: "own-submission", cancelled_at: cancelledAt, updated_at: updatedAt, custom_answers: { food: "veg" } },
    })
  })

  it.each([undefined, "https://outside.example/", ["participation", "https://outside.example/"]])("ignores unknown or duplicate sources: %s", async (from) => {
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId, from }) })
    expect(hrefs(page)).toEqual(["/app"])
    expect(nodes(page).find((props) => props.fromParticipation !== undefined)?.fromParticipation).toBe(false)
  })

  it("does not offer a return to a record that the player has not submitted", async () => {
    mocks.submission.mockResolvedValue(null)
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId, from: "participation" }) })
    expect(hrefs(page)).toEqual(["/app"])
  })

  it("still returns to the saved record if the questionnaire closes before the edit page opens", async () => {
    mocks.round.mockResolvedValue({ ...round, status: "closed" })
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId, from: "participation" }) })
    expect(hrefs(page)).toEqual([recordHref])
    expect(nodes(page).some((props) => props.fromParticipation !== undefined)).toBe(false)
  })

  it("links a zero-question registration success to its record without an empty edit action", async () => {
    const page = await SurveySuccessPage({ searchParams: Promise.resolve({ roundId, from: "participation" }) })
    expect(hrefs(page)).toEqual([recordHref, "/app"])
  })

  it("keeps the registration edit source when supplementary questions exist", async () => {
    mocks.round.mockResolvedValue({ ...round, content_config: { questions: [{ id: "note", type: "text", label: { zh: "备注" } }] } })
    const page = await SurveySuccessPage({ searchParams: Promise.resolve({ roundId, from: "participation" }) })
    expect(hrefs(page)).toEqual([recordHref, `${editHref}&from=participation`, "/app"])
    expect(nodes(page).some((props) => props.children === "editRegistration")).toBe(true)
  })

  it("keeps open matching questionnaire edits even without supplementary questions", async () => {
    mocks.round.mockResolvedValue({ ...round, purpose: "matching" })
    const page = await SurveySuccessPage({ searchParams: Promise.resolve({ roundId }) })
    expect(hrefs(page)).toEqual([recordHref, editHref, "/app"])
    expect(nodes(page).some((props) => props.children === "success.editSurvey")).toBe(true)
  })

  it.each(["https://outside.example/", ["participation", "participation"]])("does not reuse an arbitrary success-page source: %s", async (from) => {
    mocks.round.mockResolvedValue({ ...round, content_config: { questions: [{ id: "note", type: "text", label: { zh: "备注" } }] } })
    const page = await SurveySuccessPage({ searchParams: Promise.resolve({ roundId, from }) })
    expect(hrefs(page)).toEqual([recordHref, editHref, "/app"])
  })

  it("retains view-record on success after closure without restoring the edit action", async () => {
    mocks.round.mockResolvedValue({ ...round, status: "closed" })
    expect(hrefs(await SurveySuccessPage({ searchParams: Promise.resolve({ roundId }) }))).toEqual([recordHref, "/app"])
  })

  it("redirects an old success URL to the saved cancellation record", async () => {
    mocks.submission.mockResolvedValue({ id: "own-submission", cancelled_at: "2026-09-29T08:00:00Z" })
    await expect(SurveySuccessPage({ searchParams: Promise.resolve({ roundId }) })).rejects.toThrow(`redirect:${recordHref}`)
  })

  it("does not show a success record when the current player has not submitted", async () => {
    mocks.submission.mockResolvedValue(null)
    await expect(SurveySuccessPage({ searchParams: Promise.resolve({ roundId }) })).rejects.toThrow(`redirect:${editHref}`)
  })

  it.each(["matching", "registration"])("blocks new %s participation through a direct URL without rendering the form", async (purpose) => {
    mocks.round.mockResolvedValue({ ...round, purpose })
    mocks.submission.mockResolvedValue(null)
    const blockers = [{ round_id: "previous-round" }]
    mocks.reviews.mockResolvedValue({ blockers })
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(nodes(page)[0]).toMatchObject({ roundId, blockers, backHref: "/app", fromParticipation: false })
    expect(nodes(page).some((props) => props.existing !== undefined)).toBe(false)
  })

  it("also gates cancelled registrations but preserves the owned participation return link", async () => {
    mocks.submission.mockResolvedValue({ id: "saved", cancelled_at: "2026-09-29T12:00:00Z" })
    mocks.reviews.mockResolvedValue({ blockers: [{ round_id: "previous-round" }] })
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId, from: "participation" }) })
    expect(nodes(page)[0]).toMatchObject({ backHref: recordHref, fromParticipation: true })
    expect(nodes(page).some((props) => props.existing !== undefined)).toBe(false)
  })

  it("does not gate an existing active participation or prevent its edits when reviews are unavailable", async () => {
    mocks.reviews.mockRejectedValue(new Error("offline"))
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(nodes(page).some((props) => props.existing !== undefined)).toBe(true)
    expect(mocks.reviews).not.toHaveBeenCalled()
  })

  it("shows retry without an editable form if a direct visitor's review check fails", async () => {
    mocks.submission.mockResolvedValue(null)
    mocks.reviews.mockRejectedValue(new Error("offline"))
    const page = await SurveyPage({ searchParams: Promise.resolve({ round: roundId }) })
    expect(nodes(page)[0]).toMatchObject({ failed: true, blockers: [] })
    expect(nodes(page).some((props) => props.existing !== undefined)).toBe(false)
  })
})
