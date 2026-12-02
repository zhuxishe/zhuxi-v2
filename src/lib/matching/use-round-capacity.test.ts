import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RoundRegistrationCapacity } from "./registration-capacity"

const mocks = vi.hoisted(() => ({ setCapacity: vi.fn(), setRejected: vi.fn(), effect: vi.fn(), read: vi.fn() }))
vi.mock("react", () => ({
  useState: (initial: RoundRegistrationCapacity | boolean | null) => [initial, typeof initial === "boolean" ? mocks.setRejected : mocks.setCapacity],
  useEffect: mocks.effect,
}))
vi.mock("@/app/app/matching/survey/capacity-actions", () => ({ readMyRoundCapacity: mocks.read }))
import { useRoundCapacity } from "./use-round-capacity"

const full = { limit: 30, count: 30, isRegistered: false }
let cleanup: () => void

describe("availability for a player with an open form", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.stubGlobal("document", new EventTarget())
    vi.stubGlobal("window", Object.assign(new EventTarget(), { setInterval, clearInterval }))
    mocks.effect.mockImplementation((effect: () => () => void) => { cleanup = effect() })
  })
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

  it("re-enables a full round in place after another player cancels", async () => {
    const fresh = { ...full, count: 29 }
    mocks.read.mockResolvedValue(fresh)
    useRoundCapacity("round", full, true)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(mocks.read).toHaveBeenCalledWith("round")
    expect(mocks.setCapacity).toHaveBeenCalledWith(fresh)
    expect(mocks.setRejected).toHaveBeenCalledWith(false)
  })

  it("picks up a newly enabled limit on returning to the page and preserves last known capacity on a network error", async () => {
    mocks.read.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(full)
    useRoundCapacity("round", undefined, true)
    window.dispatchEvent(new Event("focus"))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.setCapacity).not.toHaveBeenCalled()
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.setCapacity).toHaveBeenCalledWith(full)
  })
})
