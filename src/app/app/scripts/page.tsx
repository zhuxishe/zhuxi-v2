import { getLocale, getTranslations } from "next-intl/server"
import { requirePlayer } from "@/lib/auth/player"
import { fetchPlayerActivityHub } from "@/lib/player-activity/queries"
import { resolveLargeActivityHomeBadge } from "@/lib/player-activity/registration-badge"
import { ActivityPageIntro } from "@/components/player/activity/ActivityPageIntro"
import { ActivitySectionHeader } from "@/components/player/activity/ActivitySectionHeader"
import { LargeActivityCard } from "@/components/player/activity/LargeActivityCard"
import { ScriptLibraryEntry } from "@/components/player/activity/ScriptLibraryEntry"
import { SocialScriptShelf } from "@/components/player/activity/SocialScriptCards"

export default async function PlayerActivityPage() {
  const player = await requirePlayer()
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations("activity"),
  ])
  const now = new Date()
  const data = await fetchPlayerActivityHub(locale, now, { includeRegistrationRound: true })
  const cards = await Promise.all(data.largeActivities.map(async (activity) => ({
    activity,
    badge: await resolveLargeActivityHomeBadge(activity, player.memberId, now),
  })))

  return (
    <div className="space-y-3.5 px-4 pb-4 pt-2.5">
      <ActivityPageIntro title={t("title")} description={t("subtitle")} />

      {data.settings.largeActivitiesEnabled ? (
        <section>
          <ActivitySectionHeader title={t("largeTitle")} href="/app/scripts/large" actionLabel={t("viewAll")} />
          {cards.length > 0 ? (
            <div className="space-y-2.5">
              {cards.map(({ activity, badge }, index) => (
                <LargeActivityCard
                  key={activity.id}
                  activity={activity}
                  badge={badge}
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
