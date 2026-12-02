import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), revalidate: vi.fn() }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc, from: mocks.from }) }))
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: async () => ({ id: "admin" }) }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }))
import { createRound } from "./actions"

const draft = {
  roundName: "活动", surveyStart: "2026-12-03T12:00", surveyEnd: "2026-12-18T21:00",
  activityStart: "2026-12-20", activityEnd: "2026-12-20", purpose: "registration" as const,
}

describe("creating a round with registration capacity", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime("2026-12-02T12:00:00+09:00")
  })
  afterEach(() => vi.useRealTimers())

  it("creates the draft and limit in the same database call", async () => {
    mocks.rpc.mockResolvedValue({ data: "round", error: null })
    await expect(createRound({ ...draft, capacity: 30 })).resolves.toEqual({ roundId: "round", contentSupported: true })
    expect(mocks.rpc).toHaveBeenCalledWith("admin_create_capped_round", {
      p_capacity: 30, p_round: expect.objectContaining({ purpose: "registration", round_name: "活动" }),
    })
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it("uses the normal draft creation when no limit is requested", async () => {
    const insert = vi.fn().mockReturnValue({ select: () => ({ single: async () => ({ data: { id: "round", config_revision: 0 } }) }) })
    mocks.from.mockReturnValue({ insert })
    expect(await createRound(draft)).toEqual({ roundId: "round", contentSupported: true })
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ status: "draft", created_by: "admin" }))
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it("does not create an unlimited draft after a failed capacity write", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "RPC unavailable" } })
    expect((await createRound({ ...draft, capacity: 30 })).error).toContain("数据库升级")
    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.revalidate).not.toHaveBeenCalled()
  })

  it("does not accept a cap for notices", async () => {
    expect((await createRound({ ...draft, purpose: "announcement", capacity: 30 })).error).toContain("通知")
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
