import { rewriteStorageUrl } from "@/lib/storage-url"
import { readLargeActivityRegistration } from "./registration"
import { hasExplicitLargeActivityStartTime } from "./selection"
import { formatTokyoDateTimeLocal } from "./tokyo-datetime"
import type { LargeActivitySummary } from "./types"

export type LargeActivityHomeBadge =
  | "open" | "full" | "registered" | "submitted" | "closed" | "coming_soon"
  | "upcoming" | "today" | "ongoing" | "recap" | "past" | "cancelled" | null

const RECAP_TAGS = new Set(["活动回顾", "回顾", "イベントレポート", "開催レポート", "振り返り"])

function hasRecap(activity: LargeActivitySummary) {
  // The detail gallery excludes the cover. An ordinary event description
  // is not a recap unless the organizer marked it as such.
  const cover = rewriteStorageUrl(activity.coverUrl)
  if (activity.galleryUrls.some((url) => url.trim() && rewriteStorageUrl(url.trim()) !== cover)) return true
  return activity.tags.some((tag) => RECAP_TAGS.has(tag.trim()))
    && Boolean(activity.content?.replace(/<[^>]*>/g, "").trim())
}

export async function resolveLargeActivityHomeBadge(
  activity: LargeActivitySummary,
  playerId: string,
  now: Date,
): Promise<LargeActivityHomeBadge> {
  if (activity.status === "cancelled") return "cancelled"
  if (activity.status !== "published") return null

  const time = now.getTime()
  const end = Date.parse(activity.endAt ?? "")
  const day = formatTokyoDateTimeLocal(activity.startAt).slice(0, 10) || activity.eventDate
  const today = formatTokyoDateTimeLocal(now.toISOString()).slice(0, 10)
  if (end <= time || (Number.isNaN(end) && day && day < today)) {
    return hasRecap(activity) ? "recap" : "past"
  }
  if (end > time && hasExplicitLargeActivityStartTime(activity) && Date.parse(activity.startAt ?? "") <= time) {
    return "ongoing"
  }

  // A date-only activity stays current for the entire Tokyo calendar day.
  const fallback = day === today ? "today" : (day || end > time) ? "upcoming" : null
  const signup = await readLargeActivityRegistration(activity, playerId, now, "badge")
  if (!signup) return fallback
  if (signup.status === "open" && !signup.href) return fallback
  if (signup.status === "coming_soon" && signup.source === "manual" && !signup.href && !signup.deadline) {
    return fallback
  }
  return signup.status === "ended" ? "closed" : signup.status
}
