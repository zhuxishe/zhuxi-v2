// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LoginSocialSection } from "./LoginSocialSection"

const mocks = vi.hoisted(() => ({
  push: vi.fn(), setSession: vi.fn(), fetch: vi.fn(), error: vi.fn(),
  sdk: { init: vi.fn(), isLoggedIn: vi.fn(), login: vi.fn(), getProfile: vi.fn(), getIDToken: vi.fn() },
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }))
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { setSession: mocks.setSession } }) }))
vi.mock("@/lib/app-launch-splash", () => ({ skipAppLaunchSplashOnce: vi.fn() }))
vi.mock("@/components/legal/LegalLinks", () => ({ LegalLinks: () => null }))
vi.mock("@line/liff", () => ({ default: mocks.sdk }))

const profile = { userId: "U0001", displayName: "测试会员", pictureUrl: "https://example.invalid/photo" }
const session = { access_token: "test-access", refresh_token: "test-refresh" }
let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubEnv("NEXT_PUBLIC_LIFF_ID", "1234-test")
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("fetch", mocks.fetch)
  mocks.sdk.init.mockResolvedValue(undefined)
  mocks.sdk.isLoggedIn.mockReturnValue(true)
  mocks.sdk.getIDToken.mockReturnValue("test-id-token")
  mocks.sdk.getProfile.mockResolvedValue({ ...profile, statusMessage: "private" })
  mocks.setSession.mockResolvedValue({ error: null })
  mocks.fetch.mockResolvedValue(Response.json({ session }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function render(search: string, nextPath = "/app") {
  window.history.replaceState(null, "", "/login" + search)
  await act(async () => root.render(createElement(LoginSocialSection, { onError: mocks.error, nextPath })))
  await act(async () => vi.dynamicImportSettled())
}

async function clickLine() {
  const button = Array.from(container.querySelectorAll("button")).find(item => item.textContent === "lineLogin")
  expect(button?.disabled).toBe(false)
  await act(async () => {
    button!.click()
    await vi.dynamicImportSettled()
  })
}

describe("LINE login before and after the LIFF redirect", () => {
  it("exposes the SDK methods our wrapper imports without initializing a real session", async () => {
    const sdk = await vi.importActual<typeof import("@line/liff")>("@line/liff")
    for (const key of Object.keys(mocks.sdk)) expect(Reflect.get(sdk.default, key)).toBeTypeOf("function")
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it.each(["", "?code=partial", "?liffClientId=partial"])("waits for a user click with %s", async (search) => {
    mocks.sdk.isLoggedIn.mockReturnValue(false)
    await render(search)
    expect(mocks.sdk.init).not.toHaveBeenCalled()
    await clickLine()
    expect(mocks.sdk.init).toHaveBeenCalledWith({ liffId: "1234-test" })
    expect(mocks.sdk.login).toHaveBeenCalledWith({ redirectUri: window.location.href })
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.push).not.toHaveBeenCalled()
    expect(mocks.error.mock.calls).toEqual([[null]])
  })

  it.each([
    ["/app/profile?tab=identity", "/app/profile?tab=identity"],
    ["https://example.invalid", "/app"],
    ["/admin", "/app"],
  ])("exchanges credentials and validates the return path %s", async (next, expected) => {
    await render("?code=test&liffClientId=1234", next)
    expect(mocks.sdk.login).not.toHaveBeenCalled()
    expect(mocks.fetch).toHaveBeenCalledOnce()
    const [target, request] = mocks.fetch.mock.calls[0]
    expect(target).toBe("/api/auth/line")
    expect(request.method).toBe("POST")
    expect(JSON.parse(request.body)).toEqual({ idToken: "test-id-token", profile })
    expect(mocks.setSession).toHaveBeenCalledWith(session)
    expect(mocks.push).toHaveBeenCalledWith(expected)
  })

  it("allows retry after an SDK initialization failure", async () => {
    mocks.sdk.init.mockRejectedValueOnce(new Error("LIFF unavailable"))
    await render("")
    await clickLine()
    expect(mocks.error).toHaveBeenLastCalledWith("LIFF unavailable")
    expect(mocks.fetch).not.toHaveBeenCalled()
    await clickLine()
    expect(mocks.sdk.init).toHaveBeenCalledTimes(2)
    expect(mocks.push).toHaveBeenCalledWith("/app")
  })

  it.each(["token", "profile", "server", "session"])("does not navigate after %s failure", async (stage) => {
    if (stage === "token") mocks.sdk.getIDToken.mockReturnValue(null)
    if (stage === "profile") mocks.sdk.getProfile.mockRejectedValue(new Error("profile unavailable"))
    if (stage === "server") mocks.fetch.mockResolvedValue(Response.json({ error: "rejected" }, { status: 401 }))
    if (stage === "session") mocks.setSession.mockResolvedValue({ error: { message: "no session" } })
    await render("?code=test&liffClientId=1234")
    expect(mocks.error).toHaveBeenLastCalledWith(expect.any(String))
    expect(mocks.push).not.toHaveBeenCalled()
    if (stage !== "session") expect(mocks.setSession).not.toHaveBeenCalled()
    if (stage === "token" || stage === "profile") expect(mocks.fetch).not.toHaveBeenCalled()
  })
})
