import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PeerScoreDirectory } from "./PeerScoreDirectory"
import { normalizePeerScoreDirectoryControls } from "@/lib/member-master/peer-score-directory-controls"
import type { MemberPeerScoreDirectory } from "@/types/member-peer-score-directory"

const controls = normalizePeerScoreDirectoryControls()
const data: MemberPeerScoreDirectory = {
  members: [
    { publication: { state: "published", score: 4.7, mode: "manual" }, memberId: "rated", fullName: "林秋", nickname: "竹叶", memberNumber: "101", score: 4.5, reviewerCount: 2, activityCount: 3, participationCount: 5, reviewCount: 4, latestReviewAt: "2026-11-18T03:00:00Z", sampleStatus: "ready" },
    { publication: { state: "locked", score: null, mode: "auto" }, memberId: "unrated", fullName: "新成员", nickname: null, memberNumber: "102", score: null, reviewerCount: 0, activityCount: 0, participationCount: 4, reviewCount: 0, latestReviewAt: null, sampleStatus: "unrated" },
  ], total: 2, page: 1, pageSize: 30, sort: "latest_review_at", direction: "desc", sampleStatus: "all", canViewMemberNumber: true,
}

describe("peer score directory presentation", () => {
  it("shows aligned desktop rows and compact mobile entries with one discoverable detail link per member", () => {
    const html = renderToStaticMarkup(createElement(PeerScoreDirectory, { result: { status: "ready", data }, controls, canSearchMemberNumber: true }))
    expect(html).toContain("林秋")
    expect(html).toContain("新成员")
    expect(html).toContain("4.5")
    expect(html).toContain("暂无有效评分")
    expect(html).toContain("样本达标")
    expect(html).toContain("03:00 更新自动分")
    expect(html).toContain("受评活动数用于判断合拍分公开资格，只统计收到有效评分的活动，同一场只计一次。")
    expect(html).toContain("活动参与数按已结束的活动统计，与玩家端一致")
    expect(html).toMatch(/受评活动数<\/dt><dd[^>]*>3<span[^>]*>场<\/span><\/dd><\/div><div[^>]*><dt[^>]*>活动参与数<\/dt><dd[^>]*>5</)
    expect(html).toMatch(/活动参与数<\/dt><dd[^>]*>4<span/)
    expect(html).toContain("4.7 分")
    expect(html).toContain("手动指定")
    expect(html).toContain("未开放")
    expect(html).toContain('name="publication"')
    expect(html).toContain("2026-11-18 12:00")
    expect(html).toContain('href="/admin/peer-scores/rated"')
    expect(html.match(/href="\/admin\/peer-scores\/rated"/g)).toHaveLength(1)
    expect(html).toContain('aria-label="查看林秋的合拍分数详情"')
    expect(html).toContain('aria-label="按列排序和筛选"')
    expect(html.match(/data-slot="popover-trigger"/g)).toHaveLength(7)
    expect(html).not.toContain("活动体验的长期记录")
    expect(html).not.toContain("lg:grid-cols-2")
    expect(html).toMatch(/maxlength="100"/i)
    expect(html).not.toContain("5.0")
    expect(html).not.toMatch(/<table|overflow-x-auto|min-w-\[/)
    expect(html).toContain('method="get"')
    expect(html).toContain("从新到旧（默认）")
    expect(html).not.toContain('name="page"')
  })
  it("hides member numbers and number-search promises for ordinary administrators", () => {
    const safeData = { ...data, canViewMemberNumber: false, members: data.members.map((member) => ({ ...member, memberNumber: null })) }
    const html = renderToStaticMarkup(createElement(PeerScoreDirectory, { result: { status: "ready", data: safeData }, controls, canSearchMemberNumber: false }))
    expect(html).not.toContain("会员编号")
    expect(html).toContain('placeholder="姓名或昵称"')
  })
  it("keeps filters on pagination links and uses wrapping controls for narrow screens", () => {
    const selected = normalizePeerScoreDirectoryControls({ search: "林秋", publication: "manual", status: "ready", window: "7d", sort: "activity_count", direction: "asc", page: "2" })
    const html = renderToStaticMarkup(createElement(PeerScoreDirectory, { result: { status: "ready", data: { ...data, total: 90, page: 2 } }, controls: selected, canSearchMemberNumber: true }))
    expect(html).toContain("第 2 / 3 页")
    expect(html).toContain('href="/admin/peer-scores?search=%E6%9E%97%E7%A7%8B&amp;publication=manual&amp;status=ready&amp;window=7d&amp;sort=activity_count&amp;direction=asc&amp;page=3"')
    for (const [name, value] of [["status", "ready"], ["window", "7d"], ["sort", "activity_count"], ["direction", "asc"]]) {
      expect(html).toContain(`name="${name}" value="${value}"`)
    }
    expect(html).toContain('aria-label="合拍分数名单分页"')
  })
  it("keeps older databases usable without confusing missing participation data with zero", () => {
    const older = { ...data, members: data.members.map(member => ({ ...member, participationCount: undefined })) }
    const html = renderToStaticMarkup(createElement(PeerScoreDirectory, { result: { status: "ready", data: older }, controls, canSearchMemberNumber: true }))
    expect(html).toMatch(/活动参与数<\/dt><dd[^>]*>—<\/dd>/)
    expect(html).toContain("参与统计尚未配置")
    expect(html.match(/data-slot="popover-trigger"/g)).toHaveLength(6)
  })
  it.each(["asc", "desc"] as const)("sorts by participation %s across pages including unrated members", direction => {
    const selected = normalizePeerScoreDirectoryControls({ search: "竹", status: "unrated", sort: "participation_count", direction, page: "2" })
    const html = renderToStaticMarkup(createElement(PeerScoreDirectory, { result: { status: "ready", data: { ...data, total: 90, page: 2 } }, controls: selected, canSearchMemberNumber: true }))
    expect(html).toContain(`活动参与数 · ${direction === "asc" ? "从少到多" : "从多到少"}`)
    expect(html).toContain(`status=unrated&amp;sort=participation_count${direction === "asc" ? "&amp;direction=asc" : ""}&amp;page=3`)
    expect(html).not.toContain("暂无有效评分的成员排在")
    expect(html).toContain('name="sort" value="participation_count"')
  })
  it("keeps the column filters accessible when there are no matching members", () => {
    const selected = normalizePeerScoreDirectoryControls({ window: "7d", status: "unrated" })
    const html = renderToStaticMarkup(createElement(PeerScoreDirectory, {
      result: { status: "ready", data: { ...data, members: [], total: 0 } }, controls: selected, canSearchMemberNumber: true,
    }))
    expect(html).toContain("没有符合条件的成员")
    expect(html.match(/data-slot="popover-trigger"/g)).toHaveLength(7)
    expect(html).toContain("近 7 天")
  })
  it("never presents failed or undeployed reads as an empty member directory", () => {
    for (const status of ["unavailable", "error"] as const) {
      const html = renderToStaticMarkup(createElement(PeerScoreDirectory, { result: { status }, controls, canSearchMemberNumber: false }))
      expect(html).toContain(status === "error" ? "读取失败" : "暂未配置")
      expect(html).not.toContain("没有符合条件的成员")
      expect(html).not.toContain("共 <strong")
    }
  })
})
