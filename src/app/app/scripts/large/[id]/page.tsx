import Image from "next/image"
import { notFound } from "next/navigation"
import { getLocale, getTranslations } from "next-intl/server"
import { CalendarClock, CalendarDays, ExternalLink, MapPin, Ticket, UserRound, Users } from "lucide-react"
import { requirePlayer } from "@/lib/auth/player"
import { fetchPlayerLargeActivity } from "@/lib/player-activity/queries"
import { resolveLargeActivityRegistration } from "@/lib/player-activity/registration"
import { getLargeActivityBadge } from "@/lib/player-activity/selection"
import { rewriteStorageUrl } from "@/lib/storage-url"
import { formatTokyoDateTimeRange } from "@/lib/player-activity/tokyo-datetime"
import { ActivityPageIntro } from "@/components/player/activity/ActivityPageIntro"
import { MatchingSurveyLink } from "@/components/player/MatchingSurveyLink"

interface LargeActivityDetailPageProps {
  params: Promise<{ id: string }>
}

const REGISTRATION_BUTTON_CLASS = "flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"

export default async function LargeActivityDetailPage({ params }: LargeActivityDetailPageProps) {
  const player = await requirePlayer()
  const [{ id }, locale, t, capT] = await Promise.all([
    params,
    getLocale(),
    getTranslations("activity"),
    getTranslations("roundCapacity"),
  ])
  const now = new Date()
  const activity = await fetchPlayerLargeActivity(id, locale, now)
  if (!activity) notFound()

  const cover = rewriteStorageUrl(activity.coverUrl)
    ?? "/images/landing/mobile-redesign/activity-large-bg.webp"
  const badge = getLargeActivityBadge(activity, activity.latestActivityId, now)
  const registration = await resolveLargeActivityRegistration(activity, player.memberId, now)
  const registered = registration.status === "registered" || registration.status === "submitted"
  const registrationUrl = activity.status !== "cancelled" && (registration.status === "open" || registered)
    ? registration.href
    : null
  const gallery = activity.galleryUrls
    .map((url) => rewriteStorageUrl(url))
    .filter((url): url is string => Boolean(url && url !== cover))

  return (
    <article className="space-y-5 px-4 pb-7 pt-3">
      <ActivityPageIntro
        title={activity.title}
        backHref="/app/scripts/large"
        backLabel={t("backToLarge")}
      />

      <div
        className="relative overflow-hidden rounded-[22px] border border-border bg-ink shadow-soft"
        style={{ aspectRatio: activity.coverAspectRatio.replace(":", " / ") }}
      >
        <Image src={cover} alt="" fill unoptimized={cover.startsWith("https://")} priority sizes="(min-width: 448px) 416px, calc(100vw - 32px)" className="object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/8" />
        {badge && (
          <span className="absolute bottom-4 right-4 rounded-full border border-white/60 bg-white/92 px-3 py-1.5 text-xs font-semibold text-primary backdrop-blur-md">
            {t(`badges.${badge}`)}
          </span>
        )}
      </div>

      <section className="grid grid-cols-2 gap-2 rounded-[20px] border border-border bg-card p-3 shadow-soft">
        <DetailMeta
          className="col-span-2"
          icon={CalendarDays}
          label={t("dateLabel")}
          value={formatTokyoDateTimeRange(activity.startAt, activity.endAt, locale, t("datePending"))}
        />
        <DetailMeta icon={MapPin} label={t("locationLabel")} value={activity.location ?? t("locationPending")} />
        {activity.organizerName && <DetailMeta icon={UserRound} label={t("organizerLabel")} value={activity.organizerName} />}
        <DetailMeta icon={Users} label={t("capacityLabel")} value={activity.capacityNote ?? t("detailPending")} />
        <DetailMeta icon={Ticket} label={t("feeLabel")} value={activity.feeNote ?? t("detailPending")} />
        <DetailMeta
          icon={Ticket}
          label={t("registrationStatusLabel")}
          value={registration.status === "full" || registration.status === "registered" || registration.status === "submitted" ? capT(registration.status) : t(`registrationStatuses.${registration.status}`)}
        />
        {registration.deadline && (
          <DetailMeta
            icon={CalendarClock}
            label={t("registrationDeadlineLabel")}
            value={formatDeadline(registration.deadline, locale)}
          />
        )}
        {registration.capacity && (
          <DetailMeta icon={Users} label={capT("capacityLabel")}
            value={capT("countValue", { count: registration.capacity.count, limit: registration.capacity.limit })} />
        )}
      </section>

      {activity.tags.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {activity.tags.map((tag) => (
            <span key={tag} className="rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-primary">{tag}</span>
          ))}
        </div>
      ) : null}

      <section className="rounded-[20px] border border-border bg-card p-4 shadow-soft">
        <h2 className="text-base font-semibold">{t("aboutActivity")}</h2>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
          {plainText(activity.content) || activity.summary || t("detailPending")}
        </p>
      </section>

      {gallery.length > 0 ? (
        <section>
          <h2 className="mb-3 text-base font-semibold">{t("activityGallery")}</h2>
          <div className="grid grid-cols-2 gap-2">
            {gallery.map((url, index) => (
              <div key={url} className="relative aspect-square overflow-hidden rounded-2xl bg-secondary">
                <Image src={url} alt={t("galleryImageAlt", { index: index + 1 })} fill unoptimized={url.startsWith("https://")} sizes="(min-width: 448px) 202px, calc((100vw - 40px) / 2)" className="object-cover" />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {activity.status === "cancelled" ? (
        <p className="flex min-h-12 items-center justify-center rounded-xl bg-muted px-4 text-sm font-semibold text-muted-foreground" aria-disabled="true">
          {t("registrationCancelled")}
        </p>
      ) : registrationUrl ? (
        registration.source === "round" ? (
          <MatchingSurveyLink href={registrationUrl} className={REGISTRATION_BUTTON_CLASS}>
            {registered ? capT("viewRecord") : t("registerExternal")}
          </MatchingSurveyLink>
        ) : (
          <div>
            {activity.organizerName && (
              <p className="mb-2 text-center text-[13px] font-medium leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                {t("organizerLabel")} · {activity.organizerName}
              </p>
            )}
            <a href={registrationUrl} target="_blank" rel="noopener noreferrer" className={REGISTRATION_BUTTON_CLASS}>
              {activity.registrationLabel ?? t("registerExternal")}
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          </div>
        )
      ) : (
        <p className="flex min-h-12 items-center justify-center rounded-xl bg-secondary px-4 text-sm font-semibold text-primary" aria-disabled="true">
          {registration.status === "full" ? capT("fullButton") : registration.status === "closed"
            ? t("registrationClosed")
            : registration.status === "ended"
              ? t("registrationEnded")
              : registration.source === "round"
                ? t("registrationStatuses.coming_soon")
                : t("registrationPending")}
        </p>
      )}
    </article>
  )
}

function DetailMeta({
  icon: Icon,
  label,
  value,
  className = "",
}: {
  icon: typeof CalendarDays
  label: string
  value: string
  className?: string
}) {
  return (
    <div className={`min-w-0 rounded-xl bg-muted/70 p-3 ${className}`}>
      <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Icon className="size-3.5" aria-hidden="true" />{label}</span>
      <span className="mt-1 block text-sm font-semibold leading-5 [overflow-wrap:anywhere]">{value}</span>
    </div>
  )
}

function plainText(value: string | null) {
  return value?.replace(/<[^>]*>/g, "").trim() ?? ""
}

function formatDeadline(value: string, locale: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "zh-CN", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}
