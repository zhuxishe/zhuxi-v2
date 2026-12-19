import { createElement } from "react"
import { describe, expect, it } from "vitest"
import { renderWithIntl } from "@/__tests__/render-with-intl"
import { mapLargeActivityRow } from "@/lib/player-activity/selection"
import { LargeActivityCard } from "./LargeActivityCard"

function render(organizer: string | null, locale: "zh" | "ja" = "zh") {
  const activity = mapLargeActivityRow({ id: "winter", title: "冬日交流会", organizer_name: organizer }, locale)!
  return renderWithIntl(createElement(LargeActivityCard, { activity, locale, badge: "upcoming", compact: true }), locale)
}

describe("large activity card organizer", () => {
  it("places a trimmed organizer name next to the compact label", () => {
    expect(render(" 小林 ")).toContain("策划人 · 小林")
    expect(render(" 小林 ", "ja")).toContain("企画担当 · 小林")
  })

  it.each([null, "", "　 "])("omits the entire organizer row for %j", (name) => {
    const html = render(name)
    expect(html).not.toContain("策划人")
    expect(html).not.toContain("lucide-user-round")
    expect(html).toContain("即将举办")
  })
})
