// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import zh from "@/messages/zh.json"
import ja from "@/messages/ja.json"
import { CompatibilityMetric } from "./CompatibilityMetric"

let root: Root
let container: HTMLDivElement
const dialog = () => document.querySelector('[role="dialog"]')
const trigger = () => container.querySelector("button")!

async function render(props: ComponentProps<typeof CompatibilityMetric>, locale: "ja" | "zh" = "zh") {
  // eslint-disable-next-line react/no-children-prop -- next-intl requires children in its createElement props type.
  await act(async () => root.render(createElement(NextIntlClientProvider, {
    locale, messages: locale === "ja" ? ja : zh, timeZone: "Asia/Tokyo",
    children: createElement(CompatibilityMetric, props),
  })))
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe.each(["home", "profile", "community"] as const)("compatibility on %s", (variant) => {
  it.each(["zh", "ja"] as const)("shows three states without leaking unposted scores in %s", async (locale) => {
    const copy = locale === "zh" ? zh.compatibility : ja.compatibility
    for (const state of ["locked", "accumulating", "published"] as const) {
      await render({ variant, state, score: 4 }, locale)
      expect(trigger().textContent).toContain(copy.label)
      expect(trigger().textContent).toContain(state === "published" ? "4.0" : copy[state])
      await act(async () => { trigger().focus(); trigger().click() })
      expect(dialog()?.textContent).toContain(copy.title)
      expect(dialog()?.textContent).toContain("03:00")
      expect(dialog()?.textContent).toContain(copy.threshold)
      expect(dialog()?.textContent).not.toMatch(/平均|多次评分/)
      if (locale === "zh") expect(dialog()?.textContent).toContain(
        "合拍分满分为 5 分。收到至少 2 位不同伙伴的活动评价，且参与3 场以上活动后，合拍分才会公开。",
      )
      expect(dialog()?.textContent?.includes(copy.start)).toBe(state === "locked")
      if (state === "locked") {
        expect(dialog()?.textContent).toContain(locale === "zh" ? "收到首条有效评价后" : "初めて有効な評価を受けると")
        expect(dialog()?.textContent).not.toMatch(/首次参加|初めて参加/)
      }
      expect(dialog()?.textContent).not.toMatch(/你|您|あなた/)
      if (state !== "published") expect(document.body.textContent).not.toContain("4.0")
      await act(async () => dialog()!.querySelector("button")!.click())
      await vi.waitFor(() => expect(dialog()).toBeNull())
    }
  })

  it("keeps old links and pending text when the database has not migrated", async () => {
    await render({ variant, score: null })
    expect(container.textContent).toContain("待评估")
    expect(trigger()).toBeNull()
    if (variant === "home") expect(container.querySelector("a")?.getAttribute("href")).toBe("/app/matches#matching")
    await render({ variant, score: 5 })
    expect(container.textContent).toContain("5.0")
    if (variant === "home") expect(container.querySelector("a")?.getAttribute("href")).toBe("/app/profile")
  })
})
