import { getLocale, getTranslations } from "next-intl/server"
import { requirePlayer } from "@/lib/auth/player"
import { fetchPlayerActivityHub } from "@/lib/player-activity/queries"
import { getLargeActivityBadge } from "@/lib/player-activity/selection"
import { ActivityPageIntro } from "@/components/player/activity/ActivityPageIntro"
import { ActivitySectionHeader } from "@/components/player/activity/ActivitySectionHeader"
import { LargeActivityCard } from "@/components/player/activity/LargeActivityCard"
import { ScriptLibraryEntry } from "@/components/player/activity/ScriptLibraryEntry"
import { SocialScriptShelf } from "@/components/player/activity/SocialScriptCards"

export default async function PlayerActivityPage() {
  await requirePlayer()
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations("activity"),
  ])
  const now = new Date()
  const data = await fetchPlayerActivityHub(locale, now, { includeLatestBadge: true })
  const cardLabels = {
    upcoming: t("badges.upcoming"),
    latest: t("badges.latest"),
    cancelled: t("badges.cancelled"),
    datePending: t("datePending"),
    locationPending: t("locationPending"),
    planner: t("plannerLabel"),
  }

  return (
    <div className="space-y-3.5 px-4 pb-4 pt-2.5">
      <ActivityPageIntro title={t("title")} description={t("subtitle")} />

      {data.settings.largeActivitiesEnabled ? (
        <section>
          <ActivitySectionHeader title={t("largeTitle")} href="/app/scripts/large" actionLabel={t("viewAll")} />
          {data.largeActivities.length > 0 ? (
            <div className="space-y-2.5">
              {data.largeActivities.map((activity, index) => (
                <LargeActivityCard
                  key={activity.id}
                  activity={activity}
                  badge={getLargeActivityBadge(activity, data.latestActivityId, now)}
                  labels={cardLabels}
                  locale={locale}
                  compact
                  priority={index === 0}
                />
              ))}
            </div>
          ) : (
            <ActivityEmptyState label={t("emptyLarge")} />
          )}
        </section>
      ) : null}

      {data.settings.socialScriptsEnabled ? (
        <section>
          <ActivitySectionHeader title={t("socialTitle")} href="/app/scripts/social" actionLabel={t("viewAll")} />
          <SocialScriptShelf scripts={data.socialScripts} locale={locale} emptyLabel={t("emptySocial")} />
        </section>
      ) : null}

      {data.settings.scriptLibraryEnabled ? (
        <ScriptLibraryEntry title={t("libraryTitle")} description={t("libraryDescription")} />
      ) : null}
    </div>
  )
}

function ActivityEmptyState({ label }: { label: string }) {
  return (
    <div className="rounded-[22px] border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground shadow-soft">
      {label}
    </div>
  )
}
