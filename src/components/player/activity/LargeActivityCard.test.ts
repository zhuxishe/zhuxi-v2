import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { mapLargeActivityRow } from "@/lib/player-activity/selection"
import { LargeActivityCard } from "./LargeActivityCard"

const labels = { upcoming: "即将举办", latest: "最新活动", cancelled: "已取消", datePending: "日期待定", locationPending: "地点待定", planner: "策划人" }

function render(organizer: string | null) {
  const activity = mapLargeActivityRow({ id: "winter", title: "冬日交流会", organizer_name: organizer }, "zh")!
  return renderToStaticMarkup(createElement(LargeActivityCard, { activity, labels, locale: "zh", badge: "upcoming", compact: true }))
}

describe("large activity card organizer", () => {
  it("places a trimmed organizer name next to the compact label", () => {
    expect(render(" 小林 ")).toContain("策划人 · 小林")
  })

  it.each([null, "", "　 "])("omits the entire organizer row for %j", (name) => {
    const html = render(name)
    expect(html).not.toContain("策划人")
    expect(html).not.toContain("lucide-user-round")
    expect(html).toContain("即将举办")
  })
})
