import Image from "next/image"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { CalendarDays, MapPin, UserRound } from "lucide-react"
import { cn } from "@/lib/utils"
import { rewriteStorageUrl } from "@/lib/storage-url"
import type { LargeActivityHomeBadge } from "@/lib/player-activity/registration-badge"
import type { LargeActivityBadge } from "@/lib/player-activity/selection"
import type { LargeActivitySummary } from "@/lib/player-activity/types"

interface LargeActivityCardProps {
  activity: LargeActivitySummary
  badge: LargeActivityBadge | LargeActivityHomeBadge | null
  locale: string
  compact?: boolean
  priority?: boolean
}

export function LargeActivityCard({
  activity,
  badge,
  locale,
  compact = false,
  priority = false,
}: LargeActivityCardProps) {
  const t = useTranslations("activity")
  const cover = rewriteStorageUrl(activity.coverUrl)
    ?? "/images/landing/mobile-redesign/activity-large-bg.webp"

  return (
    <Link
      href={`/app/scripts/large/${activity.id}`}
      className={cn(
        "group relative flex items-end overflow-hidden border border-white/40 bg-ink shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        compact ? "min-h-[8.25rem] rounded-[20px]" : "min-h-[11.5rem] rounded-[22px]",
      )}
    >
      <Image
        src={cover}
        alt=""
        fill
        unoptimized={cover.startsWith("https://")}
        priority={priority}
        sizes="(min-width: 448px) 416px, calc(100vw - 32px)"
        className={cn(
          "object-cover transition duration-500 group-hover:scale-[1.025] motion-reduce:transition-none",
          activity.status === "cancelled" && "grayscale-[35%]",
        )}
      />
      <span className="absolute inset-0 bg-gradient-to-b from-black/8 via-black/20 to-black/82" />
      <span className={cn("relative flex w-full min-w-0 items-end gap-2 text-white", compact ? "p-3.5" : "p-4")}>
        <span className="min-w-0 flex-1">
          <span className={cn("block heading-display font-semibold leading-tight break-words drop-shadow-sm", compact ? "text-[1.35rem]" : "text-[1.55rem]")}>
            {activity.title}
          </span>
          <span className={cn("flex min-w-0 items-center gap-3 text-[13px] font-medium text-white/92", compact ? "mt-1.5" : "mt-2")}>
            <span className="inline-flex shrink-0 items-center gap-1.5">
              <CalendarDays className="size-4" aria-hidden="true" />
              {formatActivityDate(activity, locale, t("datePending"))}
            </span>
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <MapPin className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{activity.location ?? t("locationPending")}</span>
            </span>
          </span>
          {activity.organizerName && (
            <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-white/92">
              <UserRound className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate" title={activity.organizerName}>{t("plannerLabel")} · {activity.organizerName}</span>
            </span>
          )}
        </span>
        {badge && (
          <span className={cn(
            "shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold whitespace-nowrap backdrop-blur-md",
            badge === "open" ? "border-green-100 bg-green-100 text-green-950"
              : ["cancelled", "closed", "full", "past", "latest"].includes(badge)
                ? "border-white/40 bg-black/65 text-white"
                : "border-white/65 bg-white/95 text-primary",
          )}>
            {t(`badges.${badge}`)}
          </span>
        )}
      </span>
    </Link>
  )
}

export function formatActivityDate(
  activity: LargeActivitySummary,
  locale: string,
  fallback: string,
) {
  const raw = activity.startAt ?? activity.eventDate
  if (!raw) return fallback
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return fallback
  return new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "zh-CN", {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
  }).format(date)
}
