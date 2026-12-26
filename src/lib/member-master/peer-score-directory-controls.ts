import type {
  PeerScoreDirectoryControls, PeerScoreDirectoryDirection, PeerScoreDirectoryReviewWindow,
  PeerScoreDirectorySort, PeerScoreDirectoryStatus, PeerScoreSampleStatus, PeerPublicationFilter,
} from "@/types/member-peer-score-directory"

export const PEER_SCORE_STATUS_LABELS: Record<PeerScoreSampleStatus, string> = {
  ready: "样本达标", accumulating: "未达标", unrated: "暂无有效评分",
}
export const PEER_SCORE_DIRECTORY_STATUSES: Array<{ value: PeerScoreDirectoryStatus; label: string }> = [
  { value: "all", label: "全部成员" },
  { value: "ready", label: "样本达标" },
  { value: "accumulating", label: "未达标" },
  { value: "unrated", label: "暂无有效评分" },
]
export const PEER_SCORE_DIRECTORY_SORTS: Array<{ value: PeerScoreDirectorySort; label: string }> = [
  { value: "latest_review_at", label: "最近收到评分" },
  { value: "score", label: "合拍分数" },
  { value: "reviewer_count", label: "不同评价人数" },
  { value: "activity_count", label: "受评活动数" },
  { value: "participation_count", label: "活动参与数" },
  { value: "review_count", label: "有效条数" },
  { value: "sample_status", label: "样本状态" },
]
export const PEER_SCORE_DIRECTORY_WINDOWS: Array<{ value: PeerScoreDirectoryReviewWindow; label: string }> = [
  { value: "all", label: "全部时间" },
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
]

export const PUBLICATION_FILTERS: Array<{ value: PeerPublicationFilter; label: string }> = [
  { value: "all", label: "全部展示状态" },
  { value: "locked", label: "未开放" },
  { value: "accumulating", label: "累积中" },
  { value: "published", label: "已公开分数" },
  { value: "manual", label: "手动指定" },
  { value: "paused", label: "暂停公开" },
]

export type PeerScoreDirectorySearchParams = Partial<Record<"publication" | "search" | "status" | "window" | "sort" | "direction" | "page", string | string[]>>
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value

export function normalizePeerScoreDirectoryControls(input: PeerScoreDirectorySearchParams = {}): PeerScoreDirectoryControls {
  const requestedPage = first(input.page) ?? ""
  const page = /^\d+$/.test(requestedPage) ? Number(requestedPage) : 1
  return {
    publication: PUBLICATION_FILTERS.find((item) => item.value === first(input.publication))?.value ?? "all",
    search: Array.from((first(input.search) ?? "").trim()).slice(0, 100).join(""),
    status: PEER_SCORE_DIRECTORY_STATUSES.find((item) => item.value === first(input.status))?.value ?? "all",
    reviewWindow: PEER_SCORE_DIRECTORY_WINDOWS.find((item) => item.value === first(input.window))?.value ?? "all",
    sort: PEER_SCORE_DIRECTORY_SORTS.find((item) => item.value === first(input.sort))?.value ?? "latest_review_at",
    direction: first(input.direction) === "asc" ? "asc" : "desc",
    page: Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1_000_000) : 1,
  }
}

export function peerScoreDirectoryHref(controls: PeerScoreDirectoryControls, page: number): string {
  const query = new URLSearchParams()
  if (controls.search) query.set("search", controls.search)
  if (controls.publication !== "all") query.set("publication", controls.publication)
  if (controls.status !== "all") query.set("status", controls.status)
  if (controls.reviewWindow !== "all") query.set("window", controls.reviewWindow)
  if (controls.sort !== "latest_review_at") query.set("sort", controls.sort)
  if (controls.direction !== "desc") query.set("direction", controls.direction)
  if (page > 1) query.set("page", String(page))
  return `/admin/peer-scores${query.size ? `?${query}` : ""}`
}

export function isPeerScoreDirectoryDirection(value: unknown): value is PeerScoreDirectoryDirection {
  return value === "asc" || value === "desc"
}
