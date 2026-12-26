import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  vi.stubEnv("LINE_CHANNEL_ID", "test-channel")
  return { createAdminClient: vi.fn() }
})
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }))

import { POST } from "./route"

function request() {
  return new NextRequest("https://example.invalid/api/auth/line", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      idToken: "verified-token",
      profile: { userId: "U123", displayName: "LINE Member" },
    }),
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("LINE identity verification", () => {
  it.each([
    [400, "U123", "LINE token verification failed"],
    [200, "U456", "Token subject mismatch"],
  ] as const)("rejects unverified credentials before member lookup (%i, %s)", async (status, sub, error) => {
    const verify = vi.fn().mockResolvedValue(Response.json({ sub }, { status }))
    vi.stubGlobal("fetch", verify)
    const response = await POST(request())

    expect(verify).toHaveBeenCalledOnce()
    const [url, options] = verify.mock.calls[0]
    expect(url).toBe("https://api.line.me/oauth2/v2.1/verify")
    expect(options.method).toBe("POST")
    expect(Object.fromEntries(options.body)).toEqual({ id_token: "verified-token", client_id: "test-channel" })
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ error })
    expect(mocks.createAdminClient).not.toHaveBeenCalled()
  })
})
